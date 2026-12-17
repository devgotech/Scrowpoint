package courier

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Terminal Africa (TShip) API, https://docs.terminal.africa/tship. What this
// relies on, with the page it comes from:
//
//   - Auth: "Authorization: Bearer SECRET_KEY"; sandbox
//     https://sandbox.terminal.africa/v1, live https://api.terminal.africa/v1
//     (/tship/authentication). Responses are {status, message, data}.
//   - Quotes: POST /rates/shipment/quotes with inline pickup_address,
//     delivery_address and parcel, persist_data true so the rate_id can be
//     booked; each rate carries the address and parcel ids it was made for
//     (/tship/rate/get-quotes-for-shipment). Quotes "normally last 15
//     minutes" (/tship/rate, remote area section); no general expires_at is
//     documented, so we treat every rate as good for RateLifetime.
//   - Packaging: GET /packaging/default/terminal (/tship/packaging/terminal-default-packaging).
//   - Draft shipment: POST /shipments {address_from, address_to, parcel,
//     metadata} returns shipment_id (/tship/shipment/create-shipment).
//   - Booking: POST /shipments/pickup {rate_id, shipment_id}; the response's
//     extras carry tracking_number, tracking_url and shipping_label_url
//     (/tship/shipment/arrange-pickup-and-delivery-for-shipment,
//     /tship/miscallaneous/shipment-extras). No idempotency key is
//     documented, so we create the draft first, record its id, and book that
//     id once; after a timeout we read the shipment instead of retrying
//     (/tship/guides/pickup-workflow).
//   - GET /shipments/:id; POST /shipments/cancel {shipment_id} "before
//     carrier pickup", refunding the wallet (/tship/shipment/cancel-shipment,
//     /tship/ship-with-code).
//   - Webhooks: X-Terminal-Signature is the hex HMAC-SHA512 of the raw body
//     with the secret key; no timestamp is signed
//     (/tship/miscallaneous/webhook-events/handling-webhook-events). Pickup
//     events carry event_id and occurred_at; shipment events carry
//     shipment_id and updated_at (/tship/miscallaneous/sample-webhook-event-payloads).
//
// Sample bodies in the docs are partly JavaScript, not JSON (numbers as
// strings, "canceled" and "cancelled"), so numbers and statuses are read
// loosely.

const (
	// TerminalSandboxURL is used when TERMINAL_BASE_URL is empty, so a
	// forgotten setting never books live labels.
	TerminalSandboxURL = "https://sandbox.terminal.africa/v1"
	TerminalLiveURL    = "https://api.terminal.africa/v1"
	// RateLifetime is how long a Terminal rate is treated as good.
	RateLifetime = 15 * time.Minute
)

// Terminal is the Terminal Africa provider.
type Terminal struct {
	apiKey        string
	webhookSecret string
	baseURL       string
	client        *http.Client
	now           func() time.Time
	contactEmail  string // sent as the email of every address; see ContactEmailFromEnv

	mu          sync.Mutex
	packagingID string
	states      map[string]string            // Terminal's Nigerian states, see states.go
	stateCodes  map[string]string            // Terminal's state name -> its isoCode, for GET /cities
	cities      map[string]map[string]string // isoCode -> Terminal's cities by cityKey, see cities.go
}

// NewTerminal returns a Terminal client. webhookSecret defaults to apiKey:
// Terminal signs webhooks with the account's secret key. baseURL defaults to
// the sandbox.
func NewTerminal(apiKey, webhookSecret, baseURL string, client *http.Client) *Terminal {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	if baseURL == "" {
		baseURL = TerminalSandboxURL
	}
	if webhookSecret == "" {
		webhookSecret = apiKey
	}
	return &Terminal{apiKey: apiKey, webhookSecret: webhookSecret, baseURL: strings.TrimRight(baseURL, "/"), client: client, now: time.Now}
}

// Name is "terminal".
func (t *Terminal) Name() string { return "terminal" }

// apiError is an answer from Terminal that isn't a success. Message is
// Terminal's own words, cut short; it may be shown to staff, never logged
// with request values.
type apiError struct {
	Code    int
	Message string
}

func (e *apiError) Error() string {
	if e.Message == "" {
		return fmt.Sprintf("Terminal answered %d", e.Code)
	}
	return fmt.Sprintf("Terminal answered %d: %s", e.Code, e.Message)
}

type envelope struct {
	Status  bool            `json:"status"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

// call sends one request. A network failure or timeout on a request that
// changes something is ErrUncertain.
func (t *Terminal) call(ctx context.Context, method, path string, body any, out any) error {
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, t.baseURL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+t.apiKey)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := t.client.Do(req)
	if err != nil {
		if method != http.MethodGet {
			return fmt.Errorf("%w (%s)", ErrUncertain, transportReason(err))
		}
		return safeError(fmt.Sprintf("Terminal can't be reached (%s)", transportReason(err)))
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		if method != http.MethodGet {
			return fmt.Errorf("%w (reading the answer failed)", ErrUncertain)
		}
		return safeError("reading Terminal's answer failed")
	}
	var env envelope
	_ = json.Unmarshal(raw, &env)
	if resp.StatusCode >= 500 && method != http.MethodGet {
		// A server error after we sent the request: it may have been done.
		return fmt.Errorf("%w (Terminal answered %d)", ErrUncertain, resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 || !env.Status {
		return &apiError{Code: resp.StatusCode, Message: shortText(env.Message)}
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(env.Data, out); err != nil {
		return safeError("Terminal's answer wasn't in the expected shape")
	}
	return nil
}

// transportReason names a network failure without echoing the URL.
func transportReason(err error) string {
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return "timed out"
	}
	if errors.Is(err, context.Canceled) {
		return "cancelled"
	}
	return "network error"
}

// shortText keeps provider messages printable and short.
func shortText(s string) string {
	s = strings.Map(func(r rune) rune {
		if !unicode.IsPrint(r) {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	if len([]rune(s)) > 160 {
		s = string([]rune(s)[:160]) + "…"
	}
	return s
}

// flexFloat reads a JSON number or a number in a string.
type flexFloat float64

func (f *flexFloat) UnmarshalJSON(b []byte) error {
	s := strings.Trim(strings.TrimSpace(string(b)), `"`)
	if s == "" || s == "null" {
		*f = 0
		return nil
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil // an amount we can't read counts as missing
	}
	*f = flexFloat(v)
	return nil
}

// flexTime reads an RFC 3339 time, or nothing.
type flexTime time.Time

func (t *flexTime) UnmarshalJSON(b []byte) error {
	s := strings.Trim(strings.TrimSpace(string(b)), `"`)
	if s == "" || s == "null" {
		*t = flexTime{}
		return nil
	}
	v, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		*t = flexTime{}
		return nil
	}
	*t = flexTime(v)
	return nil
}

func (t flexTime) time() time.Time { return time.Time(t) }

// idOf reads a field that is an id string, or an object holding one under
// key (Terminal embeds addresses and parcels in some answers and gives ids
// in others).
func idOf(raw json.RawMessage, key string) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(raw, &obj) == nil {
		var id string
		if json.Unmarshal(obj[key], &id) == nil {
			return id
		}
	}
	return ""
}

type tAddress struct {
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name"`
	Email     string `json:"email"`
	Phone     string `json:"phone"`
	Line1     string `json:"line1"`
	Line2     string `json:"line2"`
	City      string `json:"city"`
	State     string `json:"state"`
	Country   string `json:"country"`
	Zip       string `json:"zip"`
}

// internationalPhone writes 0XXXXXXXXXX as +234XXXXXXXXXX, as in
// Terminal's samples.
func internationalPhone(p string) string {
	if strings.HasPrefix(p, "0") && len(p) == 11 {
		return "+234" + p[1:]
	}
	return p
}

// toTAddress maps an address for Terminal, which requires line2, email and
// zip: line2 falls back to the city, email to contactEmail (never a user's
// own), zip to the state's main postcode.
func toTAddress(a Address, contactEmail string) tAddress {
	last := a.LastName
	if last == "" {
		last = a.FirstName // Terminal asks for both; one-word names repeat
	}
	line2 := strings.TrimSpace(a.Line2)
	if line2 == "" {
		line2 = a.City
	}
	email := strings.TrimSpace(contactEmail)
	if email == "" {
		email = DefaultContactEmail
	}
	return tAddress{FirstName: a.FirstName, LastName: last, Email: email, Phone: internationalPhone(a.Phone),
		Line1: a.Line1, Line2: line2, City: a.City, State: a.State, Country: "NG", Zip: PostcodeFor(a.Postcode, a.State)}
}

type tItem struct {
	Description string  `json:"description"`
	Name        string  `json:"name"`
	Type        string  `json:"type"`
	Currency    string  `json:"currency"`
	Value       float64 `json:"value"`
	Quantity    int     `json:"quantity"`
	Weight      float64 `json:"weight"`
}

type tParcel struct {
	Description string  `json:"description"`
	Packaging   string  `json:"packaging"`
	WeightUnit  string  `json:"weight_unit"`
	Items       []tItem `json:"items"`
}

// defaultPackaging is Terminal's standard box, read once.
func (t *Terminal) defaultPackaging(ctx context.Context) (string, error) {
	t.mu.Lock()
	id := t.packagingID
	t.mu.Unlock()
	if id != "" {
		return id, nil
	}
	var pkg struct {
		PackagingID string `json:"packaging_id"`
	}
	if err := t.call(ctx, http.MethodGet, "/packaging/default/terminal", nil, &pkg); err != nil {
		return "", err
	}
	if pkg.PackagingID == "" {
		return "", safeError("Terminal has no default packaging")
	}
	t.mu.Lock()
	t.packagingID = pkg.PackagingID
	t.mu.Unlock()
	return pkg.PackagingID, nil
}

type tRate struct {
	RateID          string          `json:"rate_id"`
	Amount          flexFloat       `json:"amount"`
	Currency        string          `json:"currency"`
	CarrierName     string          `json:"carrier_name"`
	CarrierLogo     string          `json:"carrier_logo"`
	CarrierRef      string          `json:"carrier_reference"`
	CarrierID       string          `json:"carrier_id"`
	DeliveryTime    string          `json:"delivery_time"`
	PickupTime      string          `json:"pickup_time"`
	Used            bool            `json:"used"`
	PickupAddress   json.RawMessage `json:"pickup_address"`
	DeliveryAddress json.RawMessage `json:"delivery_address"`
	Parcel          json.RawMessage `json:"parcel"`
	Metadata        struct {
		RemoteArea struct {
			ExpiresAt flexTime `json:"expires_at"`
		} `json:"remote_area"`
	} `json:"metadata"`
}

// Quote asks Terminal for rates (POST /rates/shipment/quotes, persisted so
// the rate can be booked). Rates without an id or a price are left out.
func (t *Terminal) Quote(ctx context.Context, req QuoteRequest) ([]Rate, error) {
	pkg, err := t.defaultPackaging(ctx)
	if err != nil {
		return nil, &stepError{Step: "packaging", Err: err}
	}
	name := req.Parcel.Name
	if name == "" {
		name = "Gadget"
	}
	pickup, delivery := toTAddress(req.Pickup, t.contactEmail), toTAddress(req.Delivery, t.contactEmail)
	if pickup.State, err = t.terminalState(ctx, pickup.State); err != nil {
		return nil, &stepError{Step: "pickup_state", Err: err}
	}
	if delivery.State, err = t.terminalState(ctx, delivery.State); err != nil {
		return nil, &stepError{Step: "delivery_state", Err: err}
	}
	if pickup.City, err = t.terminalCity(ctx, pickup.State, pickup.City, pickup.Line2); err != nil {
		return nil, &stepError{Step: "pickup_city", Err: err}
	}
	if delivery.City, err = t.terminalCity(ctx, delivery.State, delivery.City, delivery.Line2); err != nil {
		return nil, &stepError{Step: "delivery_city", Err: err}
	}
	body := map[string]any{
		"pickup_address":   pickup,
		"delivery_address": delivery,
		"parcel": tParcel{Description: req.Parcel.Description, Packaging: pkg, WeightUnit: "kg", Items: []tItem{{
			Description: req.Parcel.Description, Name: name, Type: "parcel", Currency: "NGN",
			Value: req.Parcel.Value, Quantity: 1, Weight: req.Parcel.WeightKg,
		}}},
		"currency":     "NGN",
		"persist_data": true,
	}
	var raw []tRate
	if err := t.call(ctx, http.MethodPost, "/rates/shipment/quotes", body, &raw); err != nil {
		if errors.Is(err, ErrUncertain) {
			// Asking for prices changes nothing we pay for.
			return nil, &stepError{Step: "quotes", Err: safeError("Terminal didn't answer in time")}
		}
		return nil, &stepError{Step: "quotes", Err: err}
	}
	now := t.now()
	var rates []Rate
	for _, r := range raw {
		if r.RateID == "" || r.Amount <= 0 || r.Used {
			continue
		}
		currency := strings.ToUpper(r.Currency)
		if currency == "" {
			currency = "NGN"
		}
		if currency != "NGN" {
			continue
		}
		expires := now.Add(RateLifetime)
		if at := r.Metadata.RemoteArea.ExpiresAt.time(); !at.IsZero() && at.Before(expires) {
			expires = at
		}
		courierRef := r.CarrierRef
		if courierRef == "" {
			courierRef = r.CarrierID
		}
		rates = append(rates, Rate{
			ID: r.RateID, CourierName: shortText(r.CarrierName), CourierRef: courierRef, CourierLogo: r.CarrierLogo,
			Amount: float64(r.Amount), Currency: currency, DeliveryTime: shortText(r.DeliveryTime), PickupTime: shortText(r.PickupTime),
			ExpiresAt: expires, PickupAddressRef: idOf(r.PickupAddress, "address_id"),
			DeliveryAddressRef: idOf(r.DeliveryAddress, "address_id"), ParcelRef: idOf(r.Parcel, "parcel_id"),
		})
	}
	if len(rates) == 0 {
		return nil, ErrNoRates
	}
	return rates, nil
}

// Prepare creates a draft shipment (POST /shipments).
func (t *Terminal) Prepare(ctx context.Context, req PrepareRequest) (string, error) {
	if req.PickupAddressRef == "" || req.DeliveryAddressRef == "" || req.ParcelRef == "" {
		return "", errors.New("the quote is missing Terminal's address or parcel ids")
	}
	body := map[string]any{
		"address_from":     req.PickupAddressRef,
		"address_to":       req.DeliveryAddressRef,
		"parcel":           req.ParcelRef,
		"shipment_purpose": "commercial",
		"metadata":         map[string]string{"order_id": req.OrderRef},
	}
	var out tShipment
	if err := t.call(ctx, http.MethodPost, "/shipments", body, &out); err != nil {
		return "", &stepError{Step: "prepare", Err: err}
	}
	if out.ShipmentID == "" {
		return "", errors.New("Terminal didn't return a shipment id")
	}
	return out.ShipmentID, nil
}

type tEvent struct {
	CreatedAt   flexTime `json:"created_at"`
	Description string   `json:"description"`
	Location    string   `json:"location"`
	Status      string   `json:"status"`
}

type tShipment struct {
	ShipmentID     string   `json:"shipment_id"`
	Status         string   `json:"status"`
	TrackingNumber string   `json:"tracking_number"`
	Events         []tEvent `json:"events"`
	Extras         struct {
		TrackingNumber   string `json:"tracking_number"`
		TrackingURL      string `json:"tracking_url"`
		ShippingLabelURL string `json:"shipping_label_url"`
	} `json:"extras"`
	UpdatedAt flexTime `json:"updated_at"`
}

// normStatus maps Terminal's statuses (both "canceled" spellings appear).
func normStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "draft":
		return StatusDraft
	case "confirmed", "pending":
		return StatusBooked
	case "in-transit", "in_transit", "intransit", "in transit", "transit",
		"picked-up", "picked_up", "pickedup", "picked up":
		return StatusInTransit
	case "delivered":
		return StatusDelivered
	case "returned":
		return StatusReturned
	case "cancelled", "canceled":
		return StatusCancelled
	}
	return StatusUnknown
}

// statusFromWords reads a tracking line's words for one step only: the
// courier collected it (which moves no money). Delivered is never read from
// words. Anything hedged ("not", "failed", "to be", "scheduled"...) stays
// unknown.
func statusFromWords(d string) string {
	d = strings.ToLower(d)
	for _, no := range []string{"not ", "n't", "fail", "attempt", "return", "cancel", "to be ", "will be", "schedul", "await", "pending", "ready for", "deliver"} {
		if strings.Contains(d, no) {
			return StatusUnknown
		}
	}
	if strings.Contains(d, "picked up") || strings.Contains(d, "collected") || strings.Contains(d, "in transit") {
		return StatusInTransit
	}
	return StatusUnknown
}

func onlyHTTPS(u string) string {
	if strings.HasPrefix(strings.ToLower(u), "https://") && len(u) <= 500 {
		return u
	}
	return ""
}

func (s tShipment) shipment() Shipment {
	tracking := s.Extras.TrackingNumber
	if tracking == "" {
		tracking = s.TrackingNumber
	}
	out := Shipment{ID: s.ShipmentID, Status: normStatus(s.Status), TrackingNumber: shortText(tracking),
		TrackingURL: onlyHTTPS(s.Extras.TrackingURL), LabelURL: onlyHTTPS(s.Extras.ShippingLabelURL)}
	for _, e := range s.Events {
		status := normStatus(e.Status)
		if status == StatusUnknown {
			// The sandbox's tracking lines come with a status we don't know;
			// their words say what happened ("Shipment picked up",
			// "Shipment delivered").
			status = statusFromWords(e.Description)
		}
		out.Events = append(out.Events, TrackEvent{At: e.CreatedAt.time(), Status: status,
			Description: shortText(e.Description), Location: shortText(e.Location)})
	}
	return out
}

// Book arranges pickup and delivery for the draft shipment with the rate
// (POST /shipments/pickup). This is where Terminal charges the wallet.
func (t *Terminal) Book(ctx context.Context, shipmentID, rateID string) (Shipment, error) {
	if shipmentID == "" || rateID == "" {
		return Shipment{}, errors.New("booking needs the shipment and the rate")
	}
	var out tShipment
	if err := t.call(ctx, http.MethodPost, "/shipments/pickup", map[string]any{"rate_id": rateID, "shipment_id": shipmentID}, &out); err != nil {
		return Shipment{}, &stepError{Step: "book", Err: err}
	}
	s := out.shipment()
	if s.ID == "" {
		s.ID = shipmentID
	}
	return s, nil
}

// GetShipment reads a shipment (GET /shipments/:id).
func (t *Terminal) GetShipment(ctx context.Context, shipmentID string) (Shipment, error) {
	if !safeID(shipmentID) {
		return Shipment{}, errors.New("not a Terminal shipment id")
	}
	var out tShipment
	if err := t.call(ctx, http.MethodGet, "/shipments/"+shipmentID, nil, &out); err != nil {
		return Shipment{}, &stepError{Step: "get_shipment", Err: err}
	}
	s := out.shipment()
	if s.ID == "" {
		s.ID = shipmentID
	}
	return s, nil
}

// Cancel cancels a shipment before pickup (POST /shipments/cancel).
func (t *Terminal) Cancel(ctx context.Context, shipmentID string) (Shipment, error) {
	if !safeID(shipmentID) {
		return Shipment{}, errors.New("not a Terminal shipment id")
	}
	var out tShipment
	if err := t.call(ctx, http.MethodPost, "/shipments/cancel", map[string]any{"shipment_id": shipmentID}, &out); err != nil {
		return Shipment{}, &stepError{Step: "cancel", Err: err}
	}
	s := out.shipment()
	if s.ID == "" {
		s.ID = shipmentID
	}
	return s, nil
}

// safeID allows Terminal's ids ("SH-40208776515") and nothing that could
// change the URL path.
func safeID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, c := range id {
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// SignTerminal is the X-Terminal-Signature for body: hex HMAC-SHA512 with
// the secret key. Tests use it to sign fixtures.
func SignTerminal(secret string, body []byte) string {
	mac := hmac.New(sha512.New, []byte(secret))
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

type tWebhook struct {
	EventID    string          `json:"event_id"`
	Event      string          `json:"event"`
	OccurredAt flexTime        `json:"occurred_at"`
	Data       json.RawMessage `json:"data"`
}

type tPickupData struct {
	PickupID    string   `json:"pickup_id"`
	Version     int64    `json:"version"`
	ShipmentIDs []string `json:"shipment_ids"`
	NextAction  string   `json:"next_action"`
}

// ParseWebhook checks X-Terminal-Signature against the raw body in constant
// time, refuses events older than MaxWebhookAge, and maps the event.
func (t *Terminal) ParseWebhook(body []byte, header http.Header, now time.Time) (WebhookEvent, error) {
	got := strings.ToLower(strings.TrimSpace(header.Get("X-Terminal-Signature")))
	sig, err := hex.DecodeString(got)
	if err != nil || len(sig) != sha512.Size || t.webhookSecret == "" {
		return WebhookEvent{}, ErrBadSignature
	}
	mac := hmac.New(sha512.New, []byte(t.webhookSecret))
	mac.Write(body)
	if !hmac.Equal(mac.Sum(nil), sig) {
		return WebhookEvent{}, ErrBadSignature
	}

	var hook tWebhook
	if err := json.Unmarshal(body, &hook); err != nil || hook.Event == "" {
		return WebhookEvent{}, ErrBadWebhook
	}
	ev := WebhookEvent{Name: shortText(hook.Event), OccurredAt: hook.OccurredAt.time()}

	if strings.HasPrefix(hook.Event, "pickup.") {
		var d tPickupData
		if err := json.Unmarshal(hook.Data, &d); err != nil {
			return WebhookEvent{}, ErrBadWebhook
		}
		ev.ShipmentIDs = d.ShipmentIDs
		ev.NextAction = shortText(d.NextAction)
		ev.Key = hook.EventID
		if ev.Key == "" {
			ev.Key = fmt.Sprintf("%s/%s/%d", hook.Event, d.PickupID, d.Version)
		}
		switch hook.Event {
		case "pickup.completed":
			ev.Kind = EventPickedUp
		case "pickup.failed":
			ev.Kind = EventPickupFailed
		case "pickup.cancelled":
			ev.Kind = EventPickupCancelled
		default:
			ev.Kind = EventUpdated
		}
	} else if strings.HasPrefix(hook.Event, "shipment.") {
		var s tShipment
		if err := json.Unmarshal(hook.Data, &s); err != nil {
			return WebhookEvent{}, ErrBadWebhook
		}
		sh := s.shipment()
		if sh.ID != "" {
			ev.ShipmentIDs = []string{sh.ID}
		}
		ev.TrackingNumber, ev.TrackingURL, ev.Events = sh.TrackingNumber, sh.TrackingURL, sh.Events
		if ev.OccurredAt.IsZero() {
			ev.OccurredAt = s.UpdatedAt.time()
		}
		if ev.OccurredAt.IsZero() && len(sh.Events) > 0 {
			ev.OccurredAt = sh.Events[len(sh.Events)-1].At
		}
		// Shipment events have no event id: the event, the shipment and its
		// update time identify one.
		ev.Key = fmt.Sprintf("%s/%s/%s", hook.Event, sh.ID, ev.OccurredAt.UTC().Format(time.RFC3339Nano))
		switch hook.Event {
		case "shipment.in-transit":
			// Sent once, the first time the shipment moves: the courier has it.
			ev.Kind = EventPickedUp
		case "shipment.delivered":
			ev.Kind = EventDelivered
		case "shipment.returned":
			ev.Kind = EventReturned
		case "shipment.cancelled":
			ev.Kind = EventCancelled
		case "shipment.updated", "shipment.tracking_updated", "shipment.awaiting-clearance", "shipment.pending-cancellation", "shipment.created":
			ev.Kind = EventUpdated
		default:
			ev.Kind = EventIgnored
		}
		// Terminal doesn't always send shipment.in-transit (the sandbox's
		// pickup came as a plain update), so every shipment event says how
		// far the shipment has got; the service takes a step once.
		ev.Progress, ev.ProgressAt = sh.Progress()
	} else {
		ev.Kind = EventIgnored
		ev.Key = hook.EventID
	}

	if ev.Kind != EventIgnored {
		if ev.OccurredAt.IsZero() {
			ev.OccurredAt = now
		}
		if now.Sub(ev.OccurredAt) > MaxWebhookAge {
			return WebhookEvent{}, ErrStaleWebhook
		}
		// A time in the future is the provider's clock; don't trust it past now.
		if ev.OccurredAt.After(now) {
			ev.OccurredAt = now
		}
		if len(ev.ShipmentIDs) == 0 {
			return WebhookEvent{}, ErrBadWebhook
		}
		for _, id := range ev.ShipmentIDs {
			if !safeID(id) {
				return WebhookEvent{}, ErrBadWebhook
			}
		}
	}
	return ev, nil
}
