package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The seller's return address. When a return starts (a final "refund the
// buyer" ruling, or the seller accepting a return), the seller gives the
// address to send it back to, here in the escrow room: chat is closed
// during a dispute, and park delivery never had an address.
//
//  1. The return starts with no clock on the buyer: ReturnDeadline stays
//     nil and the seller has ReturnAddressWindow (48 hours, to
//     ReturnAddressDueAt) to give the address. They're reminded once,
//     ReturnAddressReminderLead before.
//  2. Once it's in, the buyer has ReturnWindow (72 hours) to send it back,
//     and is told. The seller may correct it while the item hasn't been
//     sent; the buyer's 72 hours then count from the correction, never less
//     than they had.
//  3. A seller who gives no address in 48 hours forfeits the return: the
//     buyer is refunded without sending it back (ForfeitMissingReturnAddresses).
//
// Like the buyer's delivery address (ship_to.go), the address is kept apart
// from the dispute and the order (DisputeService.returnAddr, saved with the
// disputes), so no dispute, case, queue, timeline, chat, notice or email
// carries it. Only the buyer once the return has started, the seller, and
// staff who may see the case can read it (ReturnAddressFor). It is deleted
// ShipToKeepAfterEnd after the order ends (SweepReturnAddresses), or when
// the seller deletes their account (ForgetReturnAddressesOf).

const (
	// ReturnAddressWindow is how long the seller has to give the return
	// address once a return starts.
	ReturnAddressWindow = 48 * time.Hour
	// ReturnAddressReminderLead is how long before ReturnAddressDueAt the
	// seller is reminded.
	ReturnAddressReminderLead = 24 * time.Hour
	// MaxReturnAddressNote caps the seller's note with the address.
	MaxReturnAddressNote = 300
	// ReturnAddressMissedReason is the "no return needed" reason a missed
	// return address leaves on the dispute.
	ReturnAddressMissedReason = "The seller didn't give a return address in time."
)

var (
	// ErrNoReturnAddressHere: the dispute has no return to give an address
	// for, or the buyer asked before the return started.
	ErrNoReturnAddressHere = errors.New("there's no return address on this dispute")
	// ErrReturnAddressClosed: the item has been sent, or the case moved on.
	ErrReturnAddressClosed = errors.New("you can only give or change the return address before the buyer sends the item back")
	// ErrReturnAddressNotYet: the buyer tried to send it before the seller
	// gave the address.
	ErrReturnAddressNotYet = errors.New("wait for the seller's return address; your 72 hours start once it's here")
)

// ReturnAddress is where the buyer sends the item back, and the seller's
// note (for example a park they collect from).
type ReturnAddress struct {
	Name   string `json:"name"`
	Phone  string `json:"phone"`
	Street string `json:"street"`
	City   string `json:"city"`
	State  string `json:"state"`
	Note   string `json:"note,omitempty"`
}

// ReturnAddressView answers GET and PUT /api/disputes/{id}/return-address.
type ReturnAddressView struct {
	// Address is nil until the seller gives it.
	Address *ReturnAddress `json:"returnAddress"`
	// DueAt is when the seller must give it by; ReturnDeadline when the
	// buyer must send the item by (set once the address is in).
	DueAt          *time.Time `json:"returnAddressDueAt,omitempty"`
	ReturnDeadline *time.Time `json:"returnDeadline,omitempty"`
	// CanChange: the viewer is the seller and may still give or change it.
	CanChange bool `json:"canChange"`
	// Viewer is who is asking: buyer, seller or staff.
	Viewer string `json:"viewer"`
}

// cleanReturnAddress checks the seller's address with the same rules as a
// delivery address; the message is safe to show the seller.
func cleanReturnAddress(in ReturnAddress) (*ReturnAddress, error) {
	addr, err := CleanCourierAddress(db.CourierAddress{Name: in.Name, Phone: in.Phone, Street: in.Street, City: in.City, State: in.State})
	if err != nil {
		return nil, err
	}
	note, err := cleanCourierText(in.Note, "note", MaxReturnAddressNote, false)
	if err != nil {
		return nil, err
	}
	return &ReturnAddress{Name: addr.Name, Phone: addr.Phone, Street: addr.Street, City: addr.City, State: addr.State, Note: note}, nil
}

// awaitingReturnAddress reports whether a return is waiting for the
// seller's address: it started with ReturnAddressDueAt and the buyer's
// clock hasn't started. Returns started before the address existed have a
// ReturnDeadline and no ReturnAddressDueAt, and carry on as they were.
func awaitingReturnAddress(d *db.Dispute) bool {
	return d.ReturnStage == db.ReturnStageAwaitingReturn && d.ReturnAddressDueAt != nil && d.ReturnDeadline == nil
}

// startReturnAddressLocked starts a return's wait for the seller's address:
// no clock on the buyer yet. The caller holds s.Mu.
func startReturnAddressLocked(d *db.Dispute, now time.Time) {
	due := now.Add(ReturnAddressWindow)
	d.ReturnDeadline = nil
	d.ReturnAddressDueAt = &due
	d.ReturnAddressReminderSentAt = nil
	d.ReturnAddressMissedAt = nil
}

// hasReturnAddressLocked reports whether the seller has given the address.
// The caller holds s.Mu.
func (s *DisputeService) hasReturnAddressLocked(disputeID uuid.UUID) bool {
	_, ok := s.returnAddr[disputeID]
	return ok
}

// HasReturnAddress reports whether the seller has given the dispute's
// return address (for views; never the address itself).
func (s *DisputeService) HasReturnAddress(disputeID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	return s.hasReturnAddressLocked(disputeID)
}

// returnAddressViewer is who may read a dispute's return address: "buyer",
// "seller" or "staff", or "" for anyone else. Staff follow the case's own
// rule (CanStaffAccessDispute).
func (s *DisputeService) returnAddressViewer(disputeID, userID uuid.UUID, role db.UserRole) (string, error) {
	party, err := s.disputeParty(disputeID, userID)
	if err != nil {
		return "", err
	}
	if party != "" {
		return party, nil
	}
	if s.CanStaffAccessDispute(disputeID, userID, role) {
		return "staff", nil
	}
	return "", nil
}

// ReturnAddressFor is the dispute's return address for viewerID. Who may
// ask is who may read the dispute (CanViewDispute); anyone else gets
// ErrDisputeNotFound, as for the dispute. The buyer sees it only once the
// return has started. Nobody sees it once the order has been over for
// ShipToKeepAfterEnd.
func (s *DisputeService) ReturnAddressFor(ctx context.Context, disputeID, viewerID uuid.UUID, role db.UserRole, now time.Time) (*ReturnAddressView, error) {
	viewer, err := s.returnAddressViewer(disputeID, viewerID, role)
	if err != nil {
		return nil, ErrDisputeNotFound
	}
	if viewer == "" {
		return nil, ErrDisputeNotFound
	}
	s.Mu.RLock()
	d, ok := s.DisputesByID[disputeID]
	if !ok || d.DeletedAt != nil {
		s.Mu.RUnlock()
		return nil, ErrDisputeNotFound
	}
	orderID := d.OrderID
	view := &ReturnAddressView{Viewer: viewer}
	if d.ReturnAddressDueAt != nil {
		at := *d.ReturnAddressDueAt
		view.DueAt = &at
	}
	if d.ReturnDeadline != nil {
		at := *d.ReturnDeadline
		view.ReturnDeadline = &at
	}
	started := d.ReturnStage != ""
	view.CanChange = viewer == partySeller && returnAddressOpenLocked(d)
	if a, ok := s.returnAddr[disputeID]; ok {
		out := *a
		view.Address = &out
	}
	s.Mu.RUnlock()

	if viewer == partyBuyer && !started {
		return nil, ErrNoReturnAddressHere
	}
	if s.orderService != nil {
		s.orderService.Mu.RLock()
		o, found := s.orderService.OrdersByID[orderID]
		expired := found && shipToExpired(o, now)
		s.orderService.Mu.RUnlock()
		if expired {
			return nil, ErrNoReturnAddressHere
		}
	}
	return view, nil
}

// returnAddressOpenLocked reports whether the seller may give or change the
// return address: a return is waiting for the item to be sent. The caller
// holds s.Mu.
func returnAddressOpenLocked(d *db.Dispute) bool {
	return d.DeletedAt == nil && d.ParentDisputeID == nil && !isClosed(d) &&
		d.ReturnStage == db.ReturnStageAwaitingReturn && d.ReturnTrackingNumber == ""
}

// SetReturnAddress is the seller giving (or correcting) the return address.
// The buyer's 72 hours to send it start now, or carry on if they already
// had longer, and the buyer is told the address is ready (the notice and
// email never carry it).
func (s *DisputeService) SetReturnAddress(ctx context.Context, disputeID, sellerID uuid.UUID, in ReturnAddress) (*ReturnAddressView, error) {
	addr, err := cleanReturnAddress(in)
	if err != nil {
		return nil, err
	}
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		s.Mu.Unlock()
		return nil, ErrDisputeNotFound
	}
	if !returnAddressOpenLocked(d) {
		s.Mu.Unlock()
		return nil, ErrReturnAddressClosed
	}
	now := time.Now()
	_, changed := s.returnAddr[disputeID]
	if s.returnAddr == nil {
		s.returnAddr = map[uuid.UUID]*ReturnAddress{}
	}
	s.returnAddr[disputeID] = addr
	deadline := now.Add(ReturnWindow)
	if d.ReturnDeadline != nil && d.ReturnDeadline.After(deadline) {
		deadline = *d.ReturnDeadline
	}
	d.ReturnDeadline = &deadline
	d.UpdatedAt = now
	if changed {
		s.appendTimelineLocked(d.ID, "seller", "RETURN_ADDRESS_CHANGED",
			"The seller changed the return address. The buyer has 72 hours from now to send the item back.")
	} else {
		s.appendTimelineLocked(d.ID, "seller", "RETURN_ADDRESS_GIVEN",
			"The seller gave the return address. The buyer has 72 hours to send the item back.")
	}
	s.emitDisputeEventExtraLocked(EventDisputeReturnAddressReady, d, partyBuyer, func(ev *Event) {
		if changed {
			ev.Reason = "changed"
		}
	})
	view := &ReturnAddressView{Viewer: partySeller, CanChange: true}
	out := *addr
	view.Address = &out
	if d.ReturnAddressDueAt != nil {
		at := *d.ReturnAddressDueAt
		view.DueAt = &at
	}
	at := deadline
	view.ReturnDeadline = &at
	s.Mu.Unlock()
	return view, nil
}

// RemindReturnAddresses reminds the seller, once, of each return still
// waiting for their address that is due within ReturnAddressReminderLead:
// give it, or the buyer is refunded without sending it back. The marker is
// set under the lock before the event goes out, and saved with the
// dispute. It returns how many were sent.
func (s *DisputeService) RemindReturnAddresses(now time.Time) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	sent := 0
	for id, d := range s.DisputesByID {
		if d.DeletedAt != nil || isClosed(d) || !awaitingReturnAddress(d) || d.ReturnAddressReminderSentAt != nil || s.hasReturnAddressLocked(id) {
			continue
		}
		if !now.Before(*d.ReturnAddressDueAt) || d.ReturnAddressDueAt.Sub(now) > ReturnAddressReminderLead {
			continue
		}
		reminded := now
		d.ReturnAddressReminderSentAt = &reminded
		s.emitDisputeEventLocked(EventDisputeReturnAddressDue, d, partySeller)
		sent++
	}
	return sent
}

// ForfeitMissingReturnAddresses refunds the buyer, without the item coming
// back, on each return whose seller gave no address by ReturnAddressDueAt.
// A ruling's return keeps the ruling's fee choice; a return the seller
// accepted refunds as a checked return would (the item price and delivery,
// not our fee). Both settle through settleRuling, run right after this by
// SweepDisputes, which retries a failure. It reports whether anything
// changed.
func (s *DisputeService) ForfeitMissingReturnAddresses(now time.Time) bool {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	changed := false
	for id, d := range s.DisputesByID {
		if d.DeletedAt != nil || d.Status != db.DisputeStatusAdminMediation || !awaitingReturnAddress(d) ||
			d.ReturnTrackingNumber != "" || now.Before(*d.ReturnAddressDueAt) || s.hasReturnAddressLocked(id) {
			continue
		}
		if !d.RulingReturn {
			// The seller accepted the return: refund as a checked return
			// would, with no fee back.
			d.RulingRefundFee = false
			d.RulingRefundAmount = 0
			d.MediatorNotes = "The seller accepted a return but didn't give a return address in time. The buyer is refunded and keeps the item."
		}
		outcome := db.MediationOutcomeRefundBuyer
		d.MediationOutcome = &outcome
		d.RulingNoReturnReason = ReturnAddressMissedReason
		d.ReturnStage = ""
		missed := now
		d.ReturnAddressMissedAt = &missed
		d.Status = db.DisputeStatusResolved
		due := now
		d.RulingSettlesAt = &due
		d.RulingSettledAt = nil
		d.RulingSettleError = ""
		d.UpdatedAt = now
		s.appendTimelineLocked(d.ID, "system", "RETURN_ADDRESS_MISSED",
			"The seller didn't give a return address in time, so the buyer is refunded and keeps the item.")
		s.emitDisputeEventLocked(EventDisputeReturnAddressMissed, d, partyBuyer)
		s.emitDisputeEventLocked(EventDisputeReturnAddressMissed, d, partySeller)
		changed = true
	}
	return changed
}

// SweepReturnAddresses deletes the return addresses of disputes whose order
// ended more than ShipToKeepAfterEnd ago, and of disputes or orders that no
// longer exist. An order with a dispute or appeal still open keeps them.
// Returns how many it deleted. Nothing about them is logged.
func (s *DisputeService) SweepReturnAddresses(now time.Time) int {
	s.Mu.RLock()
	orderOf := make(map[uuid.UUID]uuid.UUID, len(s.returnAddr))
	var due []uuid.UUID
	for id := range s.returnAddr {
		d, ok := s.DisputesByID[id]
		if !ok || d.DeletedAt != nil {
			due = append(due, id)
			continue
		}
		orderOf[id] = d.OrderID
	}
	s.Mu.RUnlock()
	if s.orderService != nil {
		s.orderService.Mu.RLock()
		for id, orderID := range orderOf {
			o, ok := s.orderService.OrdersByID[orderID]
			if !ok || o.DeletedAt != nil || shipToExpired(o, now) {
				due = append(due, id)
			}
		}
		s.orderService.Mu.RUnlock()
	}
	n := 0
	for _, id := range due {
		if orderID, ok := orderOf[id]; ok && s.OrderCaseOpen(orderID) {
			continue
		}
		s.Mu.Lock()
		if _, ok := s.returnAddr[id]; ok {
			delete(s.returnAddr, id)
			n++
		}
		s.Mu.Unlock()
	}
	return n
}

// ForgetReturnAddressesOf deletes the return addresses a seller gave (their
// account is being deleted, which needs every order settled first).
func (s *DisputeService) ForgetReturnAddressesOf(sellerID uuid.UUID) {
	s.Mu.RLock()
	orderOf := make(map[uuid.UUID]uuid.UUID, len(s.returnAddr))
	for id := range s.returnAddr {
		if d, ok := s.DisputesByID[id]; ok {
			orderOf[id] = d.OrderID
		}
	}
	s.Mu.RUnlock()
	var mine []uuid.UUID
	for id, orderID := range orderOf {
		if s.orderParty(orderID, sellerID) == partySeller {
			mine = append(mine, id)
		}
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	for _, id := range mine {
		delete(s.returnAddr, id)
	}
}

// Staff giving the seller more time for the return address: once per
// return, with a written reason, by staff who can handle the case. The
// buyer's 72 hours don't move (they start only once the address is in), and
// the automatic refund still follows if the new deadline passes too.
const (
	// DefaultReturnAddressExtension, MinReturnAddressExtension and
	// MaxReturnAddressExtension bound how much more time staff can give.
	DefaultReturnAddressExtension = 48 * time.Hour
	MinReturnAddressExtension     = 24 * time.Hour
	MaxReturnAddressExtension     = 72 * time.Hour
	// MinExtensionReason and MaxExtensionReason bound the staff reason.
	MinExtensionReason = 5
	MaxExtensionReason = 300
)

var (
	// ErrReturnAddressExtended: the seller's deadline was already extended
	// once on this return.
	ErrReturnAddressExtended = errors.New("the seller's deadline for the return address has already been extended once")
	// ErrNoReturnAddressWait: there's no return waiting for the seller's
	// address (none started, the address is in, or the case moved on).
	ErrNoReturnAddressWait = errors.New("this dispute isn't waiting for the seller's return address")
	// ErrExtensionReason: the reason is missing or too long.
	ErrExtensionReason = fmt.Errorf("say why the seller gets more time, in %d to %d characters", MinExtensionReason, MaxExtensionReason)
	// ErrExtensionHours: the extra time is out of range.
	ErrExtensionHours = fmt.Errorf("give the seller between %d and %d more hours", int(MinReturnAddressExtension.Hours()), int(MaxReturnAddressExtension.Hours()))
)

// ExtendReturnAddressInput is POST /api/admin/disputes/{id}/extend-return-address.
// Hours defaults to 48.
type ExtendReturnAddressInput struct {
	Hours  int    `json:"hours,omitempty"`
	Reason string `json:"reason"`
}

// ExtendReturnAddressDeadline gives the seller more time to give the return
// address. Only staff who can handle the case (canHandleLocked, as for
// escalating), never someone on the order; only while the return waits for
// the address; only once. The new deadline counts from the current one, or
// from now if that has just passed. The reminder may go again for the new
// deadline. Both sides are told the new deadline.
func (s *DisputeService) ExtendReturnAddressDeadline(ctx context.Context, disputeID, staffID uuid.UUID, role db.UserRole, in ExtendReturnAddressInput) (*db.Dispute, error) {
	reason := strings.TrimSpace(in.Reason)
	if n := len([]rune(reason)); n < MinExtensionReason || n > MaxExtensionReason {
		return nil, ErrExtensionReason
	}
	extra := DefaultReturnAddressExtension
	if in.Hours != 0 {
		extra = time.Duration(in.Hours) * time.Hour
	}
	if extra < MinReturnAddressExtension || extra > MaxReturnAddressExtension {
		return nil, ErrExtensionHours
	}
	if !db.IsMediatorRole(role) && role != db.RoleAdmin {
		return nil, ErrDisputeForbidden
	}

	s.Mu.RLock()
	first, found := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if found {
		orderID = first.OrderID
	}
	s.Mu.RUnlock()
	if !found {
		return nil, ErrDisputeNotFound
	}
	if s.isOrderParty(ctx, orderID, staffID) {
		return nil, ErrOwnDispute
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok || d.DeletedAt != nil {
		return nil, ErrDisputeNotFound
	}
	if !canHandleLocked(d, staffID, role) {
		return nil, ErrDisputeForbidden
	}
	if isClosed(d) || !awaitingReturnAddress(d) || s.hasReturnAddressLocked(disputeID) {
		return nil, ErrNoReturnAddressWait
	}
	if d.ReturnAddressExtendedAt != nil {
		return nil, ErrReturnAddressExtended
	}
	now := time.Now()
	from := *d.ReturnAddressDueAt
	if from.Before(now) {
		from = now
	}
	due := from.Add(extra)
	d.ReturnAddressDueAt = &due
	d.ReturnAddressReminderSentAt = nil
	extended := now
	d.ReturnAddressExtendedAt = &extended
	st := staffStateLocked(d)
	by := staffID
	st.ReturnAddressExtendedBy, st.ReturnAddressExtensionReason = &by, reason
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, "admin", "RETURN_ADDRESS_EXTENDED",
		fmt.Sprintf("Staff gave the seller until %s to give the return address. The buyer's 72 hours still start only once it's in.", due.Format(time.RFC3339)))
	s.emitDisputeEventLocked(EventDisputeReturnAddressExtended, d, partySeller)
	s.emitDisputeEventLocked(EventDisputeReturnAddressExtended, d, partyBuyer)
	return copyDisputeLocked(d), nil
}
