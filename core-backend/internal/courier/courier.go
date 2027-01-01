// Package courier talks to a delivery aggregator (one company whose API books
// many couriers) for Scrowpoint's courier option (D6,
// context_docs/16_delivery_methods.md). Provider is the thin interface the
// rest of the app uses; Terminal Africa (TShip) implements it today, and
// another aggregator such as Shipbubble can replace it without the services
// changing.
//
// Nothing here moves escrow money or changes orders: the services decide
// what a quote, a booking or a webhook means for an order.
package courier

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"
)

// Address is a pickup or delivery address in Nigeria.
type Address struct {
	FirstName string
	LastName  string
	Phone     string // 0XXXXXXXXXX
	Email     string // not used by Terminal: the provider's contact email is sent instead
	Line1     string
	Line2     string // area or landmark; the city is used when empty
	City      string
	State     string
	Postcode  string
}

// Parcel is the gadget being sent: one item, its declared value (the item
// price, naira) and an estimated weight in kg.
type Parcel struct {
	Description string
	Name        string
	Value       float64
	WeightKg    float64
}

// QuoteRequest asks for prices to send Parcel from Pickup to Delivery.
type QuoteRequest struct {
	Pickup   Address
	Delivery Address
	Parcel   Parcel
}

// Rate is one courier's price. The Ref fields are the provider's ids for the
// addresses and parcel the rate was made for; booking needs them.
type Rate struct {
	ID           string
	CourierName  string
	CourierRef   string // the provider's id for the courier (same courier across quotes)
	CourierLogo  string
	Amount       float64
	Currency     string
	DeliveryTime string // as the provider words it, e.g. "Within 3 days"
	PickupTime   string
	// ExpiresAt is when the provider stops honouring the rate.
	ExpiresAt          time.Time
	PickupAddressRef   string
	DeliveryAddressRef string
	ParcelRef          string
}

// Normalised shipment statuses.
const (
	StatusDraft     = "draft"
	StatusBooked    = "booked"
	StatusInTransit = "in_transit"
	StatusDelivered = "delivered"
	StatusReturned  = "returned"
	StatusCancelled = "cancelled"
	StatusUnknown   = "unknown"
)

// TrackEvent is one tracking update.
type TrackEvent struct {
	At          time.Time
	Status      string // normalised
	Description string
	Location    string
}

// Shipment is a booked (or draft) shipment as the provider reports it.
type Shipment struct {
	ID             string
	Status         string // normalised
	TrackingNumber string
	TrackingURL    string
	LabelURL       string
	Events         []TrackEvent
}

// Progress is how far the parcel has got by the provider's own account: the
// shipment's status, or the furthest of its tracking lines. It returns
// EventDelivered, EventPickedUp (the courier has it), or "" (not collected
// yet, or returned or cancelled, which only webhooks report), and when that
// happened (zero if no tracking line says). Delivered comes only from a
// status the provider gave, never from a line's words.
func (s Shipment) Progress() (EventKind, time.Time) {
	if s.Status == StatusReturned || s.Status == StatusCancelled {
		// Going back or called off: no step from earlier lines.
		return "", time.Time{}
	}
	picked, delivered := s.Status == StatusInTransit, s.Status == StatusDelivered
	var pickedAt, deliveredAt time.Time
	earliest := func(cur, t time.Time) time.Time {
		if cur.IsZero() || (!t.IsZero() && t.Before(cur)) {
			return t
		}
		return cur
	}
	for _, e := range s.Events {
		switch e.Status {
		case StatusInTransit:
			picked, pickedAt = true, earliest(pickedAt, e.At)
		case StatusDelivered:
			delivered, deliveredAt = true, earliest(deliveredAt, e.At)
		}
	}
	switch {
	case delivered:
		return EventDelivered, deliveredAt
	case picked:
		return EventPickedUp, pickedAt
	}
	return "", time.Time{}
}

// PrepareRequest makes a shipment that isn't booked yet, so its id can be
// recorded before anything is paid for.
type PrepareRequest struct {
	OrderRef           string // our order id, sent as metadata
	PickupAddressRef   string
	DeliveryAddressRef string
	ParcelRef          string
}

// What a webhook says happened (WebhookEvent.Kind).
type EventKind string

const (
	// EventPickedUp: the courier has the parcel (pickup completed, or the
	// shipment's first movement).
	EventPickedUp EventKind = "picked_up"
	// EventPickupFailed: a pickup attempt failed. NextAction says whether the
	// provider retries ("wait") or the seller must drop it off ("dropoff").
	EventPickupFailed EventKind = "pickup_failed"
	// EventPickupCancelled: no rider is coming; NextAction "dropoff" means
	// the seller must take it to the hub.
	EventPickupCancelled EventKind = "pickup_cancelled"
	EventDelivered       EventKind = "delivered"
	EventReturned        EventKind = "returned"
	EventCancelled       EventKind = "cancelled"
	// EventUpdated: a tracking update with no step of its own.
	EventUpdated EventKind = "updated"
	// EventIgnored: an event we don't use (transactions, addresses...).
	EventIgnored EventKind = "ignored"
)

// WebhookEvent is a verified webhook, mapped to what it means for us.
type WebhookEvent struct {
	// Progress is how far the shipment has got by its own status and lines
	// (shipment events only; see Shipment.Progress), and when.
	Progress   EventKind
	ProgressAt time.Time
	Kind       EventKind
	// Name is the provider's event name ("pickup.completed").
	Name string
	// Key identifies this event for de-duplicating retries and replays.
	Key            string
	ShipmentIDs    []string
	TrackingNumber string
	TrackingURL    string
	OccurredAt     time.Time
	NextAction     string
	Events         []TrackEvent
}

var (
	// ErrBadSignature: the webhook isn't signed with our key.
	ErrBadSignature = errors.New("courier webhook signature is missing or wrong")
	// ErrStaleWebhook: the webhook is older than MaxWebhookAge.
	ErrStaleWebhook = errors.New("courier webhook is too old")
	// ErrBadWebhook: the body isn't a webhook we can read.
	ErrBadWebhook = errors.New("courier webhook body can't be read")
	// ErrUncertain: the call may or may not have gone through (a timeout or
	// a dropped connection). The caller must look before trying again.
	ErrUncertain = errors.New("the courier provider didn't answer; the request may or may not have gone through")
	// ErrNoRates: no courier can take this parcel between these places.
	ErrNoRates = errors.New("no courier can deliver between these addresses")
)

// MaxWebhookAge is the oldest webhook accepted. Terminal's signature has no
// timestamp, so this and de-duplication are what stop an old body being
// replayed; Terminal's own replays keep the original time, so a replay older
// than this has to be handled by hand.
const MaxWebhookAge = 7 * 24 * time.Hour

// Provider is a delivery aggregator. Every call takes a context; callers set
// the timeout. Book must never be retried blindly: on ErrUncertain, read the
// shipment with GetShipment first.
type Provider interface {
	// Name is the provider's key ("terminal"), used in the webhook URL.
	Name() string
	Quote(ctx context.Context, req QuoteRequest) ([]Rate, error)
	// Prepare creates an unbooked shipment and returns its id.
	Prepare(ctx context.Context, req PrepareRequest) (string, error)
	// Book books the shipment with the chosen rate and pays for the label.
	Book(ctx context.Context, shipmentID, rateID string) (Shipment, error)
	GetShipment(ctx context.Context, shipmentID string) (Shipment, error)
	// Cancel cancels a shipment the courier hasn't collected yet.
	Cancel(ctx context.Context, shipmentID string) (Shipment, error)
	// ParseWebhook checks the signature and reads the event.
	ParseWebhook(body []byte, header http.Header, now time.Time) (WebhookEvent, error)
}

// Config is how the provider is chosen, from the environment.
type Config struct {
	Provider      string // "" (off) or "terminal"
	APIKey        string
	WebhookSecret string
	BaseURL       string
	ContactEmail  string // email sent on every address, never a user's own
}

// ConfigFromEnv reads COURIER_PROVIDER, TERMINAL_API_KEY,
// TERMINAL_WEBHOOK_SECRET and TERMINAL_BASE_URL.
func ConfigFromEnv() Config {
	return Config{
		Provider:      strings.ToLower(strings.TrimSpace(os.Getenv("COURIER_PROVIDER"))),
		APIKey:        strings.TrimSpace(os.Getenv("TERMINAL_API_KEY")),
		WebhookSecret: strings.TrimSpace(os.Getenv("TERMINAL_WEBHOOK_SECRET")),
		BaseURL:       strings.TrimSpace(os.Getenv("TERMINAL_BASE_URL")),
		ContactEmail:  ContactEmailFromEnv(os.Getenv),
	}
}

// New returns the configured provider, or nil when couriers are off. An
// unknown provider or a missing key is an error, so a typo doesn't quietly
// turn couriers off.
func New(cfg Config, client *http.Client) (Provider, error) {
	switch cfg.Provider {
	case "", "off", "none":
		return nil, nil
	case "terminal":
		if cfg.APIKey == "" {
			return nil, errors.New("COURIER_PROVIDER=terminal needs TERMINAL_API_KEY")
		}
		t := NewTerminal(cfg.APIKey, cfg.WebhookSecret, cfg.BaseURL, client)
		t.contactEmail = cfg.ContactEmail
		return t, nil
	}
	return nil, errors.New("COURIER_PROVIDER must be empty (off) or \"terminal\"")
}
