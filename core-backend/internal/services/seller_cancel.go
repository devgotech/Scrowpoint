package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// A seller can cancel a paid order before shipping it ("I can't fulfil
// this"): the buyer gets everything back, our fee included, through Paystack,
// and the seller gets a strike. 3 strikes in 90 days pauses their listings
// until staff remove one. Step 1 of the "sellers can't cancel" card; the
// ship-by deadline and mutual cancel come later (context_docs/13, M10).

const (
	// StrikeWindow is how far back strikes count.
	StrikeWindow = 90 * 24 * time.Hour
	// StrikesToPause is how many strikes in StrikeWindow pause a seller's listings.
	StrikesToPause = 3
	// Limits for the seller's own words when the reason is "other", and for
	// staff notes when removing a strike.
	minCancelNote = 5
	maxCancelNote = 300
)

var (
	// ErrSellerCancelReason: no reason, or not one of ours.
	ErrSellerCancelReason = errors.New("choose why you're cancelling: sold elsewhere, damaged or faulty, can't ship, or other")
	// ErrSellerCancelNote: "other" needs the seller's words, 5 to 300 characters.
	ErrSellerCancelNote = fmt.Errorf("tell the buyer why in %d to %d characters", minCancelNote, maxCancelNote)
	// ErrNotOrderSeller: only the order's seller can cancel it this way.
	ErrNotOrderSeller = errors.New("only the seller can cancel this order")
	// ErrSellerCancelState: the order isn't paid-and-not-sent (unpaid, sent,
	// disputed, already cancelled or settled).
	ErrSellerCancelState = errors.New("only a paid order you haven't sent yet can be cancelled")
	// ErrStrikeNotFound: no such strike for this seller.
	ErrStrikeNotFound = errors.New("strike not found")
	// ErrStrikeAlreadyRemoved: staff already removed it.
	ErrStrikeAlreadyRemoved = errors.New("this strike was already removed")
	// ErrStrikeNote: removing a strike needs a note, 5 to 300 characters.
	ErrStrikeNote = fmt.Errorf("add a note of %d to %d characters saying why the strike is removed", minCancelNote, maxCancelNote)
)

// SellerCancelInput is what the seller sends: a reason code and, for
// "other", their own words.
type SellerCancelInput struct {
	Reason string `json:"reason"`
	Note   string `json:"note,omitempty"`
}

// SellerCancelResult is the cancelled (refunded) order and where the seller
// now stands.
type SellerCancelResult struct {
	Order          *db.Order       `json:"order"`
	Strike         db.SellerStrike `json:"strike"`
	ActiveStrikes  int             `json:"activeStrikes"`
	StrikesToPause int             `json:"strikesToPause"`
	ListingsPaused bool            `json:"listingsPaused"`
	// ListingBackOnSale: the listing went back on the marketplace (can't
	// ship, other); false when it came off sale (sold elsewhere, damaged).
	ListingBackOnSale bool `json:"listingBackOnSale"`
}

// SellerStrikes is a seller's strike record, for the seller and for staff.
type SellerStrikes struct {
	SellerID       uuid.UUID         `json:"sellerId"`
	Strikes        []db.SellerStrike `json:"strikes"`
	ActiveStrikes  int               `json:"activeStrikes"`
	StrikesToPause int               `json:"strikesToPause"`
	WindowDays     int               `json:"windowDays"`
	// ListingsPausedAt: when the listings were paused; nil when they aren't.
	ListingsPausedAt *time.Time `json:"listingsPausedAt,omitempty"`
}

// SellerCancelReasonText says the seller's reason in plain words for the
// buyer: "it was sold elsewhere", or the seller's note for "other".
func SellerCancelReasonText(reason, note string) string {
	switch reason {
	case db.SellerCancelSoldElsewhere:
		return "it was sold elsewhere"
	case db.SellerCancelDamaged:
		return "it's damaged or faulty"
	case db.SellerCancelCantShip:
		return "they can't send it"
	}
	if n := strings.TrimSpace(note); n != "" {
		return n
	}
	return "they can't complete the order"
}

// SellerCancelReasonLabel names the seller's reason as they chose it, for
// their own emails and staff ("Sold elsewhere"); "other" shows their note.
// It also names a strike's reason, which can be a missed ship-by deadline.
func SellerCancelReasonLabel(reason, note string) string {
	switch reason {
	case db.SellerCancelSoldElsewhere:
		return "Sold elsewhere"
	case db.SellerCancelDamaged:
		return "Damaged or faulty"
	case db.SellerCancelCantShip:
		return "Can't ship"
	case db.StrikeShipDeadlineMissed:
		return "Missed the ship-by deadline"
	}
	if n := strings.TrimSpace(note); n != "" {
		return "Other: " + n
	}
	return "Other"
}

// cleanCancelNote trims a note, checks its length and hides contact details
// (the buyer sees it, as in the trade chat).
func cleanCancelNote(note string) (string, bool) {
	note = strings.Join(strings.Fields(note), " ")
	n := utf8.RuneCountInString(note)
	if n < minCancelNote || n > maxCancelNote {
		return "", false
	}
	masked, _, _ := SanitizeTradeChatMessage(note)
	return masked, true
}

// SellerCancel cancels a paid order its seller hasn't sent. The buyer is
// refunded everything they paid, including our fee (the payment sweep sends
// it through Paystack); the listing comes off sale (sold elsewhere, damaged)
// or goes back on (can't ship, other); the seller gets a strike, and a third
// in 90 days pauses their listings. The order lock is held from the check to
// the state change, so a double tap, or marking it shipped at the same
// moment, lets exactly one through.
func (s *EscrowService) SellerCancel(ctx context.Context, orderID, sellerID uuid.UUID, in SellerCancelInput) (*SellerCancelResult, error) {
	reason := strings.TrimSpace(in.Reason)
	if !db.ValidSellerCancelReason(reason) {
		return nil, ErrSellerCancelReason
	}
	note := ""
	if reason == db.SellerCancelOther {
		cleaned, ok := cleanCancelNote(in.Note)
		if !ok {
			return nil, ErrSellerCancelNote
		}
		note = cleaned
	}
	if s.authService != nil && s.authService.userIsStaff(sellerID) {
		return nil, ErrStaffCannotTrade
	}

	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil {
		return nil, err
	}
	if order.Listing == nil || order.Listing.SellerID != sellerID {
		if order.BuyerID == sellerID {
			return nil, ErrNotOrderSeller
		}
		return nil, errors.New("order not found")
	}

	now := time.Now()
	notes := "Seller cancelled before shipping: " + reason
	refunded, err := s.refundBuyer(ctx, orderID, true, notes, func(o *db.Order) error {
		if o.DeletedAt != nil || o.EscrowState != db.EscrowStateFundsHeld || o.ShippedAt != nil || o.TrackingNumber != "" {
			return ErrSellerCancelState
		}
		o.CancelledAt = &now
		o.CancelReason = db.CancelReasonSeller
		o.SellerCancelReason = reason
		o.SellerCancelNote = note
		return nil
	})
	if err != nil {
		return nil, err
	}

	backOnSale := s.orderService.settleListingAfterSellerCancel(ctx, refunded, reason)
	strike, active := s.orderService.addStrike(sellerID, orderID, reason, now)
	paused := s.authService.listingsPaused(sellerID)
	if !paused && active >= StrikesToPause {
		paused = s.authService.setListingsPaused(sellerID, &now)
		if paused {
			log.Printf("[STRIKES] Seller %s has %d strikes in 90 days: listings paused", sellerID, active)
		}
	}

	if listing, ok := s.orderService.listingService.lookup(refunded.ListingID); ok {
		refunded.Listing = listing
	}
	ev := orderEvent(EventOrderSellerCancelled, refunded)
	ev.Reason = reason
	ev.Text = note
	ev.Strikes = active
	ev.ListingsPaused = paused
	ev.ListingBackOnSale = backOnSale
	if seller, err := s.authService.GetUserByID(ctx, sellerID); err == nil {
		if pub := db.NewPublicSeller(seller); pub != nil {
			ev.SellerName = pub.DisplayName
		}
	}
	s.events.emit(ev)

	out := *refunded
	return &SellerCancelResult{
		Order: &out, Strike: strike, ActiveStrikes: active, StrikesToPause: StrikesToPause,
		ListingsPaused: paused, ListingBackOnSale: backOnSale,
	}, nil
}

// settleListingAfterSellerCancel takes the listing off sale when it was sold
// elsewhere or is damaged, and otherwise puts it back on sale (as cancelUnpaid
// does) unless another order holds it. It reports whether it's back on sale.
func (s *OrderService) settleListingAfterSellerCancel(ctx context.Context, order *db.Order, reason string) bool {
	s.Mu.RLock()
	stillHeld := s.listingHeldByOtherOrderLocked(order.ListingID, order.ID)
	s.Mu.RUnlock()
	if stillHeld {
		return false
	}
	if reason == db.SellerCancelSoldElsewhere || reason == db.SellerCancelDamaged {
		if err := s.listingService.TakeOffSale(ctx, order.ListingID); err != nil {
			log.Printf("[ORDER] take listing %s off sale after seller cancelled order %s: %v", order.ListingID, order.ID, err)
		}
		return false
	}
	if err := s.listingService.UnlockListing(ctx, order.ListingID); err != nil {
		log.Printf("[ORDER] unlock listing %s after seller cancelled order %s: %v", order.ListingID, order.ID, err)
		return false
	}
	return true
}

// activeStrikes counts strikes staff haven't removed from the last 90 days.
func activeStrikes(list []*db.SellerStrike, now time.Time) int {
	n := 0
	for _, st := range list {
		if st.RemovedAt == nil && now.Sub(st.CreatedAt) < StrikeWindow {
			n++
		}
	}
	return n
}

// addStrike records a strike for the seller and returns it with their count
// of active strikes.
func (s *OrderService) addStrike(sellerID, orderID uuid.UUID, reason string, now time.Time) (db.SellerStrike, int) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.Strikes == nil {
		s.Strikes = make(map[uuid.UUID][]*db.SellerStrike)
	}
	strike := &db.SellerStrike{ID: uuid.New(), SellerID: sellerID, OrderID: orderID, Reason: reason, CreatedAt: now}
	s.Strikes[sellerID] = append(s.Strikes[sellerID], strike)
	return *strike, activeStrikes(s.Strikes[sellerID], now)
}

// SellerStrikes returns a seller's strikes, newest first, and whether their
// listings are paused.
func (s *EscrowService) SellerStrikes(ctx context.Context, sellerID uuid.UUID, now time.Time) (*SellerStrikes, error) {
	user, err := s.authService.GetUserByID(ctx, sellerID)
	if err != nil {
		return nil, errors.New("user not found")
	}
	out := &SellerStrikes{SellerID: sellerID, Strikes: []db.SellerStrike{}, StrikesToPause: StrikesToPause,
		WindowDays: int(StrikeWindow / (24 * time.Hour))}
	s.authService.Mu.RLock()
	if user.ListingsPausedAt != nil {
		at := *user.ListingsPausedAt
		out.ListingsPausedAt = &at
	}
	s.authService.Mu.RUnlock()

	s.orderService.Mu.RLock()
	list := s.orderService.Strikes[sellerID]
	for _, st := range list {
		out.Strikes = append(out.Strikes, *st)
	}
	out.ActiveStrikes = activeStrikes(list, now)
	s.orderService.Mu.RUnlock()
	sort.Slice(out.Strikes, func(i, j int) bool { return out.Strikes[i].CreatedAt.After(out.Strikes[j].CreatedAt) })
	return out, nil
}

// SellerStrikesForStaff is a seller's strikes for a staff screen: like
// SellerStrikes, with the name of the staff member who removed each one.
func (s *EscrowService) SellerStrikesForStaff(ctx context.Context, sellerID uuid.UUID, now time.Time) (*SellerStrikes, error) {
	out, err := s.SellerStrikes(ctx, sellerID, now)
	if err != nil {
		return nil, err
	}
	for i := range out.Strikes {
		if by := out.Strikes[i].RemovedBy; by != nil {
			if staff, err := s.authService.GetUserByID(ctx, *by); err == nil {
				out.Strikes[i].RemovedByName = staff.Name
			}
		}
	}
	return out, nil
}

// RemoveSellerStrike is staff taking a strike away, with a note. When the
// seller then has fewer than 3 active strikes, their listings are unpaused.
func (s *EscrowService) RemoveSellerStrike(ctx context.Context, staffID, sellerID, strikeID uuid.UUID, note string, now time.Time) (*SellerStrikes, error) {
	note = strings.Join(strings.Fields(note), " ")
	if n := utf8.RuneCountInString(note); n < minCancelNote || n > maxCancelNote {
		return nil, ErrStrikeNote
	}
	if _, err := s.authService.GetUserByID(ctx, sellerID); err != nil {
		return nil, errors.New("user not found")
	}

	s.orderService.Mu.Lock()
	var found *db.SellerStrike
	for _, st := range s.orderService.Strikes[sellerID] {
		if st.ID == strikeID {
			found = st
		}
	}
	if found == nil {
		s.orderService.Mu.Unlock()
		return nil, ErrStrikeNotFound
	}
	if found.RemovedAt != nil {
		s.orderService.Mu.Unlock()
		return nil, ErrStrikeAlreadyRemoved
	}
	by := staffID
	found.RemovedAt = &now
	found.RemovedBy = &by
	found.RemovalNote = note
	active := activeStrikes(s.orderService.Strikes[sellerID], now)
	s.orderService.Mu.Unlock()

	unpaused := false
	if active < StrikesToPause && s.authService.listingsPaused(sellerID) {
		s.authService.setListingsPaused(sellerID, nil)
		unpaused = true
		// IDs come from the request; the staff audit log records who and which.
		log.Printf("[STRIKES] A strike was removed and the seller's listings are unpaused")
	}
	s.events.emit(Event{Kind: EventSellerStrikeRemoved, UserID: sellerID, Strikes: active, ListingsPaused: !unpaused && s.authService.listingsPaused(sellerID), Unpaused: unpaused})
	return s.SellerStrikesForStaff(ctx, sellerID, now)
}

// listingsPaused reports whether the user's listings are paused.
func (s *AuthService) listingsPaused(userID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	u, ok := s.UsersByID[userID]
	return ok && u.ListingsPausedAt != nil
}

// setListingsPaused pauses (at) or unpauses (nil) the user's listings and
// reports whether they are paused now.
func (s *AuthService) setListingsPaused(userID uuid.UUID, at *time.Time) bool {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	u, ok := s.UsersByID[userID]
	if !ok {
		return false
	}
	if at == nil {
		u.ListingsPausedAt = nil
	} else if u.ListingsPausedAt == nil {
		t := *at
		u.ListingsPausedAt = &t
	}
	u.UpdatedAt = time.Now()
	return u.ListingsPausedAt != nil
}
