package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The ship-by deadline (M10 step 3, context_docs/13 "When the seller doesn't
// ship"). A paid order must be sent within 3 days of payment. The seller is
// reminded at 24 and 6 hours left and can ask once for 2 more days, which the
// buyer accepts or declines (no answer in 12 hours grants it). Once the
// deadline passes the buyer can cancel; 2 days after it the cancel starts on
// its own. A cancel holds the money in escrow for 24 hours (cancel_pending):
// the plan's pending wallet balance waits on the licensing question, so the
// lock is escrow itself. In those 24 hours a seller who did send it before
// the cancel objects with a dated waybill and the order goes back on its way;
// a buyer who got it anyway keeps the order. Otherwise the buyer is refunded
// everything, our fee included, through Paystack, the seller gets a strike
// and the listing comes off sale.
//
// Every change happens under the order lock with its state checked there, so
// a buyer's cancel and a seller marking it shipped at the deadline, or an
// objection and the 24-hour sweep, have exactly one winner. Every timer is a
// field on the order, so a restart picks up where it left off.

const (
	// ShipByWindow is how long the seller has to send a paid order.
	ShipByWindow = 72 * time.Hour
	// ShipExtensionTime is how much more time one extension gives.
	ShipExtensionTime = 48 * time.Hour
	// ShipExtensionAnswerWindow is how long the buyer has to answer a
	// request for more time before it's granted.
	ShipExtensionAnswerWindow = 12 * time.Hour
	// ShipCancelAutoAfter is how long after the deadline the cancel starts
	// on its own when the buyer hasn't cancelled (day 5).
	ShipCancelAutoAfter = 48 * time.Hour
	// ShipCancelHold is how long the money stays held after a cancel, for
	// the seller to show proof it was sent before.
	ShipCancelHold = 24 * time.Hour
	// Reminders to the seller before the deadline.
	shipByFirstReminder  = 24 * time.Hour
	shipBySecondReminder = 6 * time.Hour
)

var (
	// ErrShipDuringCancel: the order was cancelled for late shipping, so it
	// can't be marked shipped now.
	ErrShipDuringCancel = errors.New("this order was cancelled because the time to send it ran out, so don't send it now. If you sent it before the cancel, show the waybill or courier receipt in the escrow room instead")
	// ErrShipByNotPassed: the buyer can cancel only once the deadline passed.
	ErrShipByNotPassed = errors.New("you can cancel and get a refund once the time to send it has passed")
	// ErrShipCancelState: the order isn't paid-and-not-sent, so there is
	// nothing to cancel for late shipping.
	ErrShipCancelState = errors.New("only a paid order the seller hasn't sent can be cancelled for late shipping")
	// ErrNotOrderBuyer: only the order's buyer can do this.
	ErrNotOrderBuyer = errors.New("only the buyer can do this")
	// ErrShipExtensionReason: no reason, or not one of ours.
	ErrShipExtensionReason = errors.New("choose why you need more time: a holiday, the courier is closed, waiting on stock, or other")
	// ErrShipExtensionNote: "other" needs the seller's words.
	ErrShipExtensionNote = fmt.Errorf("tell the buyer why in %d to %d characters", minCancelNote, maxCancelNote)
	// ErrShipExtensionUsed: the seller already asked once.
	ErrShipExtensionUsed = errors.New("you've already asked for more time on this order; it can only be asked once")
	// ErrShipExtensionLate: the deadline has passed.
	ErrShipExtensionLate = errors.New("the time to send it has passed, so it's too late to ask for more")
	// ErrShipExtensionState: only a paid order not sent yet can get more time.
	ErrShipExtensionState = errors.New("only a paid order you haven't sent yet can get more time")
	// ErrShipExtensionNotPending: nothing to answer.
	ErrShipExtensionNotPending = errors.New("there's no request for more time waiting for your answer")
	// ErrShipObjectionState: no cancel waiting for the seller's proof.
	ErrShipObjectionState = errors.New("this order isn't waiting for proof that it was sent")
	// ErrShipObjectionLate: the 24 hours have passed.
	ErrShipObjectionLate = errors.New("the 24 hours to show proof have passed, so the refund stands. If you did send it, contact support with the waybill")
	// ErrShipObjectionDatedAfter: the courier's date is after the cancel.
	ErrShipObjectionDatedAfter = errors.New("the courier's date is after the order was cancelled. You were told not to send it after the cancel, so the refund stands")
	// ErrShipObjectionDate: no date, a date before payment, or in the future.
	ErrShipObjectionDate = errors.New("enter the date and time shown on the waybill or courier receipt; it must be after the buyer paid and not in the future")
	// ErrShipKeepState: there's no cancel the buyer can take back.
	ErrShipKeepState = errors.New("this order isn't waiting on a cancel, so there's nothing to keep")
	// ErrShipProofDisputeState: no accepted proof to question.
	ErrShipProofDisputeState = errors.New("you can question the seller's proof only while the order is on its way after they showed it")
)

// ShipExtensionInput is the seller's request for 2 more days.
type ShipExtensionInput struct {
	Reason string `json:"reason"`
	Note   string `json:"note,omitempty"`
}

// ShipObjectionInput is the seller's proof they sent it before the cancel:
// photos of the waybill or courier receipt (private uploads, purpose
// "shipping_proof") and the date and time on it.
type ShipObjectionInput struct {
	PhotoKeys      []string  `json:"photoKeys"`
	CourierDate    time.Time `json:"courierDate"`
	Carrier        string    `json:"carrier,omitempty"`
	TrackingNumber string    `json:"trackingNumber,omitempty"`
}

// ShipExtensionReasonText says why the seller asked for more time, in plain
// words for the buyer: "a public holiday", or the seller's note.
func ShipExtensionReasonText(reason, note string) string {
	switch reason {
	case db.ShipExtensionHoliday:
		return "a public holiday"
	case db.ShipExtensionCourierClosed:
		return "the courier is closed"
	case db.ShipExtensionWaitingStock:
		return "they're waiting on stock"
	}
	if n := strings.TrimSpace(note); n != "" {
		return n
	}
	return "they need a little more time"
}

// shippedOrder reports whether the seller has recorded sending it.
func shippedOrder(o *db.Order) bool {
	return o.ShippedAt != nil || o.TrackingNumber != ""
}

// orderSellerLocked is the order's seller. The caller holds the order lock
// (the listing lock is taken after it, as everywhere else).
func (s *EscrowService) orderSellerLocked(o *db.Order) uuid.UUID {
	if o.Listing != nil {
		return o.Listing.SellerID
	}
	if listing, ok := s.orderService.listingService.lookup(o.ListingID); ok {
		return listing.SellerID
	}
	return uuid.Nil
}

// shipEventLocked is an order event with the listing attached, so the
// notifier knows the seller. The order's ship-by records are replaced, never
// changed in place, so the copy can be read after the lock is let go.
func (s *EscrowService) shipEventLocked(kind EventKind, o *db.Order) Event {
	ev := orderEvent(kind, o)
	if ev.Order.Listing == nil {
		if listing, ok := s.orderService.listingService.lookup(o.ListingID); ok {
			ev.Order.Listing = listing
		}
	}
	return ev
}

// lockedOrder finds a live order under the order lock, which the caller
// releases. It returns nil when there is none.
func (s *EscrowService) lockedOrder(orderID uuid.UUID) *db.Order {
	s.orderService.Mu.Lock()
	o, ok := s.orderService.OrdersByID[orderID]
	if !ok || o.DeletedAt != nil {
		return nil
	}
	return o
}

// RequestShipExtension is the seller asking, once and before the deadline,
// for 2 more days. The buyer is told and has 12 hours to answer.
func (s *EscrowService) RequestShipExtension(ctx context.Context, orderID, sellerID uuid.UUID, in ShipExtensionInput, now time.Time) (*db.Order, error) {
	reason := strings.TrimSpace(in.Reason)
	if !db.ValidShipExtensionReason(reason) {
		return nil, ErrShipExtensionReason
	}
	note := ""
	if reason == db.ShipExtensionOther {
		cleaned, ok := cleanCancelNote(in.Note)
		if !ok {
			return nil, ErrShipExtensionNote
		}
		note = cleaned
	}
	if s.authService != nil && s.authService.userIsStaff(sellerID) {
		return nil, ErrStaffCannotTrade
	}

	o := s.lockedOrder(orderID)
	defer s.orderService.Mu.Unlock()
	if o == nil {
		return nil, errors.New("order not found")
	}
	if s.orderSellerLocked(o) != sellerID {
		if o.BuyerID == sellerID {
			return nil, ErrNotOrderSeller
		}
		return nil, errors.New("order not found")
	}
	if o.EscrowState != db.EscrowStateFundsHeld || shippedOrder(o) || o.ShipBy == nil {
		return nil, ErrShipExtensionState
	}
	if o.ShipExtension != nil {
		return nil, ErrShipExtensionUsed
	}
	if !now.Before(*o.ShipBy) {
		return nil, ErrShipExtensionLate
	}
	o.ShipExtension = &db.ShipExtension{
		Reason: reason, Note: note, Status: db.ShipExtensionPending,
		RequestedAt: now, AnswerBy: now.Add(ShipExtensionAnswerWindow),
		OldShipBy: *o.ShipBy, NewShipBy: o.ShipBy.Add(ShipExtensionTime),
	}
	o.UpdatedAt = now
	s.events.emit(s.shipEventLocked(EventOrderShipExtensionAsked, o))
	out := *o
	return &out, nil
}

// AnswerShipExtension is the buyer accepting or declining the seller's
// request for more time.
func (s *EscrowService) AnswerShipExtension(ctx context.Context, orderID, buyerID uuid.UUID, accept bool, now time.Time) (*db.Order, error) {
	if s.authService != nil && s.authService.userIsStaff(buyerID) {
		return nil, ErrStaffCannotTrade
	}
	o := s.lockedOrder(orderID)
	defer s.orderService.Mu.Unlock()
	if o == nil {
		return nil, errors.New("order not found")
	}
	if o.BuyerID != buyerID {
		if s.orderSellerLocked(o) == buyerID {
			return nil, ErrNotOrderBuyer
		}
		return nil, errors.New("order not found")
	}
	if o.EscrowState != db.EscrowStateFundsHeld || shippedOrder(o) || o.ShipExtension == nil || o.ShipExtension.Status != db.ShipExtensionPending {
		return nil, ErrShipExtensionNotPending
	}
	status := db.ShipExtensionDeclined
	if accept {
		status = db.ShipExtensionAccepted
	}
	answerShipExtensionLocked(o, status, now)
	s.events.emit(s.shipEventLocked(EventOrderShipExtensionAnswered, o))
	out := *o
	return &out, nil
}

// answerShipExtensionLocked records the answer to a pending request; when
// it's granted the deadline moves and the reminders can go again for the new
// one. The caller holds the order lock.
func answerShipExtensionLocked(o *db.Order, status string, now time.Time) {
	ext := *o.ShipExtension
	ext.Status = status
	at := now
	ext.AnsweredAt = &at
	o.ShipExtension = &ext
	if status == db.ShipExtensionAccepted || status == db.ShipExtensionAutoGranted {
		shipBy := ext.NewShipBy
		o.ShipBy = &shipBy
		o.ShipByReminded24hAt = nil
		o.ShipByReminded6hAt = nil
	}
	o.UpdatedAt = now
}

// BuyerShipCancel is the buyer's "Cancel and refund" once the deadline has
// passed with nothing sent. The money stays held for 24 hours while the
// seller can show proof they sent it before now; a request for more time
// still waiting is declined by it.
func (s *EscrowService) BuyerShipCancel(ctx context.Context, orderID, buyerID uuid.UUID, now time.Time) (*db.Order, error) {
	if s.authService != nil && s.authService.userIsStaff(buyerID) {
		return nil, ErrStaffCannotTrade
	}
	o := s.lockedOrder(orderID)
	defer s.orderService.Mu.Unlock()
	if o == nil {
		return nil, errors.New("order not found")
	}
	if o.BuyerID != buyerID {
		if s.orderSellerLocked(o) == buyerID {
			return nil, ErrNotOrderBuyer
		}
		return nil, errors.New("order not found")
	}
	if o.EscrowState != db.EscrowStateFundsHeld || shippedOrder(o) || o.ShipBy == nil {
		return nil, ErrShipCancelState
	}
	if now.Before(*o.ShipBy) {
		return nil, ErrShipByNotPassed
	}
	if err := s.startShipCancelLocked(o, false, now); err != nil {
		return nil, err
	}
	out := *o
	return &out, nil
}

// startShipCancelLocked moves a paid, unsent order to cancel_pending with
// the seller's 24 hours to object. The caller holds the order lock and has
// checked the order.
func (s *EscrowService) startShipCancelLocked(o *db.Order, automatic bool, now time.Time) error {
	if err := db.ValidateStateTransition(o.EscrowState, db.EscrowStateCancelPending); err != nil {
		return ErrShipCancelState
	}
	if o.ShipExtension != nil && o.ShipExtension.Status == db.ShipExtensionPending {
		ext := *o.ShipExtension
		ext.Status = db.ShipExtensionDeclined
		at := now
		ext.AnsweredAt = &at
		o.ShipExtension = &ext
	}
	o.EscrowState = db.EscrowStateCancelPending
	o.ShipCancel = &db.ShipCancel{StartedAt: now, Automatic: automatic, ObjectBy: now.Add(ShipCancelHold)}
	o.UpdatedAt = now
	s.events.emit(s.shipEventLocked(EventOrderShipCancelStarted, o))
	return nil
}

// ObjectToShipCancel is the seller showing, within 24 hours of the cancel, a
// waybill or courier receipt dated before it. The order goes back on its way
// with that as its shipping record, the buyer is told why, and there's no
// strike. Proof dated after the cancel is refused and the refund stands.
func (s *EscrowService) ObjectToShipCancel(ctx context.Context, orderID, sellerID uuid.UUID, in ShipObjectionInput, now time.Time) (*db.Order, error) {
	if s.authService != nil && s.authService.userIsStaff(sellerID) {
		return nil, ErrStaffCannotTrade
	}
	photos, err := checkProofPhotos(in.PhotoKeys, sellerID, MinProofPhotos, "the waybill or courier receipt, showing its date")
	if err != nil {
		return nil, &ShipmentProofError{err.Error()}
	}
	carrier := strings.Join(strings.Fields(in.Carrier), " ")
	tracking := strings.Join(strings.Fields(in.TrackingNumber), " ")
	if len([]rune(carrier)) > 60 || len([]rune(tracking)) > 64 {
		return nil, &ShipmentProofError{"the courier name or tracking number is too long"}
	}

	o := s.lockedOrder(orderID)
	defer s.orderService.Mu.Unlock()
	if o == nil {
		return nil, errors.New("order not found")
	}
	if s.orderSellerLocked(o) != sellerID {
		if o.BuyerID == sellerID {
			return nil, ErrNotOrderSeller
		}
		return nil, errors.New("order not found")
	}
	if o.EscrowState != db.EscrowStateCancelPending || o.ShipCancel == nil || o.ShipCancel.Outcome != "" {
		return nil, ErrShipObjectionState
	}
	cancel := *o.ShipCancel
	if !now.Before(cancel.ObjectBy) {
		return nil, ErrShipObjectionLate
	}
	courier := in.CourierDate
	if courier.IsZero() || courier.After(now) || (o.PaidAt != nil && courier.Before(*o.PaidAt)) {
		return nil, ErrShipObjectionDate
	}
	if !courier.Before(cancel.StartedAt) {
		return nil, ErrShipObjectionDatedAfter
	}
	if err := db.ValidateStateTransition(o.EscrowState, db.EscrowStateInTransit); err != nil {
		return nil, ErrShipObjectionState
	}
	ended := now
	cancel.Outcome = db.ShipCancelObjected
	cancel.EndedAt = &ended
	cancel.Objection = &db.ShipObjection{PhotoKeys: photos, CourierDate: courier, Carrier: carrier, TrackingNumber: tracking, SubmittedAt: now}
	o.ShipCancel = &cancel
	o.EscrowState = db.EscrowStateInTransit
	shippedAt := courier
	o.ShippedAt = &shippedAt
	if carrier != "" {
		o.TrackingCarrier = carrier
	} else if o.TrackingCarrier == "" {
		o.TrackingCarrier = "Courier (from the waybill)"
	}
	if tracking != "" {
		o.TrackingNumber = tracking
	}
	o.UpdatedAt = now
	s.events.emit(s.shipEventLocked(EventOrderShipCancelObjected, o))
	out := *o
	return &out, nil
}

// KeepShipCancelledOrder is the buyer saying the gadget arrived after the
// cancel and they want to keep it: the cancel ends, the 48-hour inspection
// starts as if they had marked it received, and the seller gets no strike.
func (s *EscrowService) KeepShipCancelledOrder(ctx context.Context, orderID, buyerID uuid.UUID, now time.Time) (*db.Order, error) {
	if s.authService != nil && s.authService.userIsStaff(buyerID) {
		return nil, ErrStaffCannotTrade
	}
	o := s.lockedOrder(orderID)
	defer s.orderService.Mu.Unlock()
	if o == nil {
		return nil, errors.New("order not found")
	}
	if o.BuyerID != buyerID {
		if s.orderSellerLocked(o) == buyerID {
			return nil, ErrNotOrderBuyer
		}
		return nil, errors.New("order not found")
	}
	if o.EscrowState != db.EscrowStateCancelPending || o.ShipCancel == nil || o.ShipCancel.Outcome != "" {
		return nil, ErrShipKeepState
	}
	// cancel_pending -> in_transit -> inspection_period, both checked.
	if db.ValidateStateTransition(o.EscrowState, db.EscrowStateInTransit) != nil ||
		db.ValidateStateTransition(db.EscrowStateInTransit, db.EscrowStateInspectionPeriod) != nil {
		return nil, ErrShipKeepState
	}
	cancel := *o.ShipCancel
	ended := now
	cancel.Outcome = db.ShipCancelKept
	cancel.EndedAt = &ended
	o.ShipCancel = &cancel
	delivered := now
	expires := now.Add(InspectionWindow)
	o.EscrowState = db.EscrowStateInspectionPeriod
	o.DeliveredAt = &delivered
	o.InspectionExpiresAt = &expires
	o.UpdatedAt = now
	s.events.emit(s.shipEventLocked(EventOrderShipCancelKept, o))
	out := *o
	return &out, nil
}

// ShipDeadlineRun is what one sweep did.
type ShipDeadlineRun struct {
	Reminded, Granted, AutoCancelled, Refunded int
}

// ProcessShipDeadlines runs the ship-by timers: reminders at 24 and 6 hours
// left (once each), granting a request for more time the buyer didn't answer
// in 12 hours, starting the cancel 2 days after the deadline, and refunding
// a cancel whose 24 hours passed with no valid objection. The escrow worker
// calls it every minute; each step checks the order's state under the order
// lock, so it never acts twice and never races the buyer or the seller.
func (s *EscrowService) ProcessShipDeadlines(ctx context.Context, now time.Time) ShipDeadlineRun {
	var run ShipDeadlineRun
	var due []uuid.UUID
	s.orderService.Mu.Lock()
	for _, o := range s.orderService.OrdersByID {
		if o.DeletedAt != nil {
			continue
		}
		switch o.EscrowState {
		case db.EscrowStateFundsHeld:
			if o.ShipBy == nil || shippedOrder(o) {
				continue
			}
			if ext := o.ShipExtension; ext != nil && ext.Status == db.ShipExtensionPending && !now.Before(ext.AnswerBy) {
				answerShipExtensionLocked(o, db.ShipExtensionAutoGranted, now)
				s.events.emit(s.shipEventLocked(EventOrderShipExtensionAnswered, o))
				run.Granted++
			}
			if !now.Before(o.ShipBy.Add(ShipCancelAutoAfter)) {
				if s.startShipCancelLocked(o, true, now) == nil {
					run.AutoCancelled++
				}
				continue
			}
			if s.remindShipByLocked(o, now) {
				run.Reminded++
			}
		case db.EscrowStateCancelPending:
			if c := o.ShipCancel; c != nil && c.Outcome == "" && !now.Before(c.ObjectBy) {
				due = append(due, o.ID)
			}
		}
	}
	s.orderService.Mu.Unlock()

	for _, id := range due {
		if _, err := s.finishShipCancel(ctx, id, now); err != nil {
			if !errors.Is(err, errShipCancelNotDue) {
				log.Printf("[SHIP-BY] Refund after a missed ship-by deadline failed for order %s: %v", id, err)
			}
			continue
		}
		run.Refunded++
	}
	return run
}

// remindShipByLocked reminds the seller once at 24 hours left and once at 6.
// An order first seen with 6 hours or less left (after a restart, say) gets
// only the 6-hour one. The caller holds the order lock.
func (s *EscrowService) remindShipByLocked(o *db.Order, now time.Time) bool {
	left := o.ShipBy.Sub(now)
	if left <= 0 {
		return false
	}
	at := now
	switch {
	case left <= shipBySecondReminder && o.ShipByReminded6hAt == nil:
		o.ShipByReminded6hAt = &at
		if o.ShipByReminded24hAt == nil {
			first := now
			o.ShipByReminded24hAt = &first
		}
		ev := s.shipEventLocked(EventOrderShipByDue, o)
		ev.Amount = 6
		s.events.emit(ev)
		return true
	case left > shipBySecondReminder && left <= shipByFirstReminder && o.ShipByReminded24hAt == nil:
		o.ShipByReminded24hAt = &at
		ev := s.shipEventLocked(EventOrderShipByDue, o)
		ev.Amount = 24
		s.events.emit(ev)
		return true
	}
	return false
}

// errShipCancelNotDue: the order isn't a cancel whose 24 hours have passed
// (the seller objected, the buyer kept it, or another sweep got there).
var errShipCancelNotDue = errors.New("ship-deadline cancel isn't due")

// finishShipCancel refunds a cancel whose 24 hours passed: everything the
// buyer paid, our fee included, goes back through Paystack (the payment
// sweep sends it), the listing comes off sale, and the seller gets a strike
// (3 in 90 days pauses their listings).
func (s *EscrowService) finishShipCancel(ctx context.Context, orderID uuid.UUID, now time.Time) (*db.Order, error) {
	refunded, err := s.refundBuyer(ctx, orderID, true, "Ship-by deadline missed: the seller didn't send it and didn't show proof within 24 hours of the cancel.",
		func(o *db.Order) error {
			if o.DeletedAt != nil || o.EscrowState != db.EscrowStateCancelPending || o.ShipCancel == nil ||
				o.ShipCancel.Outcome != "" || now.Before(o.ShipCancel.ObjectBy) {
				return errShipCancelNotDue
			}
			at := now
			o.CancelledAt = &at
			o.CancelReason = db.CancelReasonShipDeadline
			return nil
		})
	if err != nil {
		return nil, err
	}

	s.orderService.Mu.Lock()
	var sellerID uuid.UUID
	if o, ok := s.orderService.OrdersByID[orderID]; ok {
		if o.ShipCancel != nil {
			cancel := *o.ShipCancel
			ended := now
			cancel.Outcome = db.ShipCancelRefunded
			cancel.EndedAt = &ended
			o.ShipCancel = &cancel
		}
		sellerID = s.orderSellerLocked(o)
		cp := *o
		refunded = &cp
	}
	s.orderService.Mu.Unlock()

	s.orderService.takeOffSaleAfterShipCancel(ctx, refunded)
	_, active := s.orderService.addStrike(sellerID, orderID, db.StrikeShipDeadlineMissed, now)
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
	ev := orderEvent(EventOrderShipCancelRefunded, refunded)
	ev.Strikes = active
	ev.ListingsPaused = paused
	if seller, err := s.authService.GetUserByID(ctx, sellerID); err == nil {
		if pub := db.NewPublicSeller(seller); pub != nil {
			ev.SellerName = pub.DisplayName
		}
	}
	s.events.emit(ev)
	return refunded, nil
}

// takeOffSaleAfterShipCancel takes the listing off sale (removed, not
// deleted) after a refund for a missed deadline: the seller didn't send it,
// so it shouldn't be bought again until they relist it. Left alone when
// another order holds it.
func (s *OrderService) takeOffSaleAfterShipCancel(ctx context.Context, order *db.Order) {
	s.Mu.RLock()
	held := s.listingHeldByOtherOrderLocked(order.ListingID, order.ID)
	s.Mu.RUnlock()
	if held {
		return
	}
	if err := s.listingService.TakeOffSale(ctx, order.ListingID); err != nil {
		log.Printf("[ORDER] take listing %s off sale after the ship-by refund of order %s: %v", order.ListingID, order.ID, err)
	}
}

// ShipProofDisputeInput is the buyer saying the seller's proof isn't right.
type ShipProofDisputeInput struct {
	Note string `json:"note,omitempty"`
}

// DisputeShipProof is the buyer's "This isn't right" after the seller showed
// proof it was sent before the cancel: it opens a "not received" dispute (the
// seller answers with proof of delivery; the buyer needs no photos), and the
// money stays held until a mediator decides.
func (s *DisputeService) DisputeShipProof(ctx context.Context, orderID, buyerID uuid.UUID, in ShipProofDisputeInput) (*db.Dispute, error) {
	s.orderService.Mu.RLock()
	o, ok := s.orderService.OrdersByID[orderID]
	var state db.EscrowState
	var buyer uuid.UUID
	objected := false
	if ok && o.DeletedAt == nil {
		state, buyer = o.EscrowState, o.BuyerID
		objected = o.ShipCancel != nil && o.ShipCancel.Outcome == db.ShipCancelObjected && !o.ShipCancel.Disputed
	}
	s.orderService.Mu.RUnlock()
	if !ok || buyer == uuid.Nil {
		return nil, errors.New("order not found")
	}
	if buyer != buyerID {
		return nil, ErrNotOrderBuyer
	}
	if state != db.EscrowStateInTransit || !objected {
		return nil, ErrShipProofDisputeState
	}
	notes := "The buyer says the seller's proof of sending isn't right (shown after the order was cancelled for late shipping)."
	if n := strings.Join(strings.Fields(in.Note), " "); n != "" {
		masked, _, _ := SanitizeTradeChatMessage(n)
		if r := []rune(masked); len(r) > maxCancelNote {
			masked = string(r[:maxCancelNote])
		}
		notes += " Buyer's words: " + masked
	}
	dispute, err := s.OpenDispute(ctx, buyerID, OpenDisputeInput{OrderID: orderID, IssueType: IssueNotReceived, Notes: notes})
	if err != nil {
		return nil, err
	}
	s.orderService.Mu.Lock()
	if o, ok := s.orderService.OrdersByID[orderID]; ok && o.ShipCancel != nil {
		cancel := *o.ShipCancel
		cancel.Disputed = true
		o.ShipCancel = &cancel
	}
	s.orderService.Mu.Unlock()
	return dispute, nil
}

// BackfillShipBy gives paid, unsent orders saved before the deadline existed
// a ship-by time: 3 days from payment, but never sooner than 3 days from now,
// because those sellers were never told about a deadline. paidAt is when each
// order's payment was confirmed, where known. Run once at start-up after the
// state is restored; it returns how many orders it set.
func (s *OrderService) BackfillShipBy(now time.Time, paidAt map[uuid.UUID]time.Time) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	n := 0
	for id, o := range s.OrdersByID {
		if o.DeletedAt != nil || o.EscrowState != db.EscrowStateFundsHeld || o.ShipBy != nil || shippedOrder(o) {
			continue
		}
		paid, ok := paidAt[id]
		if !ok {
			paid = o.UpdatedAt
		}
		if o.PaidAt == nil {
			p := paid
			o.PaidAt = &p
		}
		shipBy := paid.Add(ShipByWindow)
		if floor := now.Add(ShipByWindow); shipBy.Before(floor) {
			shipBy = floor
		}
		o.ShipBy = &shipBy
		n++
	}
	return n
}
