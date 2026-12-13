package services

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Mutual cancel: before a paid order is sent, either side can ask the other
// to cancel it. If the other side accepts, the buyer gets everything back,
// our fee included, the listing goes back on sale and nobody gets a strike.
// Step 2 of the "sellers can't cancel" card (context_docs/13, M10).

const (
	// CancelRequestTTL is how long the other side has to answer.
	CancelRequestTTL = 24 * time.Hour
	// maxCancelRequestNote is the longest optional note.
	maxCancelRequestNote = 300
	// maxCancelRequestsPerSide stops one side from asking again and again.
	maxCancelRequestsPerSide = 3
)

// Events about mutual cancel. Reason is the asker's side ("buyer" or
// "seller"); the others say who they go to (UserID).
const (
	// EventCancelRequested goes to the other side (Text: the asker's note,
	// ExpiresAt: when it lapses, SellerName: the seller's public name).
	EventCancelRequested EventKind = "order_cancel_requested"
	// EventCancelRequestAnswered goes to the asker when the request was
	// declined or expired (Reason "declined" or "expired"), and to the other
	// side when it was withdrawn (Reason "withdrawn").
	EventCancelRequestAnswered EventKind = "order_cancel_request_answered"
	// EventOrderMutualCancelled goes to both sides: the request was accepted
	// and the buyer is refunded everything (Reason: the asker's side,
	// ListingBackOnSale: the listing is on sale again).
	EventOrderMutualCancelled EventKind = "order_mutual_cancelled"
	// EventSellerStrikeRemoved tells the seller (UserID) staff removed a
	// strike (Strikes: active strikes left, Unpaused: their listings are live
	// again).
	EventSellerStrikeRemoved EventKind = "seller_strike_removed"
)

var (
	// ErrCancelRequestState: the order isn't paid-and-not-sent any more.
	ErrCancelRequestState = errors.New("only a paid order that hasn't been sent can be cancelled by agreement")
	// ErrCancelRequestOpen: there's already a request waiting for an answer.
	ErrCancelRequestOpen = errors.New("there's already a cancel request waiting for an answer on this order")
	// ErrCancelRequestLimit: this side has asked too many times.
	ErrCancelRequestLimit = errors.New("you've already asked to cancel this order three times")
	// ErrCancelRequestNote: the note is too long.
	ErrCancelRequestNote = errors.New("keep your note to 300 characters or fewer")
	// ErrCancelRequestNone: no open request to answer or withdraw.
	ErrCancelRequestNone = errors.New("there's no open cancel request on this order")
	// ErrCancelRequestOwn: you can't answer your own request.
	ErrCancelRequestOwn = errors.New("you can't answer your own request; wait for the other side or withdraw it")
	// ErrCancelRequestNotYours: only the asker can withdraw it.
	ErrCancelRequestNotYours = errors.New("only the person who asked can withdraw the request")
)

// CancelRequestView is a cancel request as one side of the order sees it.
type CancelRequestView struct {
	ID        uuid.UUID `json:"id"`
	From      string    `json:"from"`
	Mine      bool      `json:"mine"`
	Note      string    `json:"note,omitempty"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// MutualCancelState is where an order stands for the person asking: the
// latest request (nil when there's none or the order moved on) and whether
// they can ask now.
type MutualCancelState struct {
	Request *CancelRequestView `json:"request"`
	CanAsk  bool               `json:"canAsk"`
}

// MutualCancelResult is a cancelled-by-agreement order.
type MutualCancelResult struct {
	Order             *db.Order `json:"order"`
	ListingBackOnSale bool      `json:"listingBackOnSale"`
}

// cancelWindowOpen reports whether an order can still be cancelled by
// agreement: paid, nothing sent, not ended.
func cancelWindowOpen(o *db.Order) bool {
	return o.DeletedAt == nil && o.EscrowState == db.EscrowStateFundsHeld && o.ShippedAt == nil && o.TrackingNumber == ""
}

// effectiveCancelStatus is a request's status now: an open one lapses after
// 24 hours and closes when the order has moved on.
func effectiveCancelStatus(r *db.CancelRequest, o *db.Order, now time.Time) string {
	if r.Status != db.CancelRequestOpen {
		return r.Status
	}
	if !cancelWindowOpen(o) {
		return db.CancelRequestClosed
	}
	if !now.Before(r.ExpiresAt) {
		return db.CancelRequestExpired
	}
	return db.CancelRequestOpen
}

// openCancelRequestLocked is the order's open request, if any. The caller
// holds the order lock.
func (s *OrderService) openCancelRequestLocked(o *db.Order, now time.Time) *db.CancelRequest {
	for _, r := range s.CancelRequests[o.ID] {
		if effectiveCancelStatus(r, o, now) == db.CancelRequestOpen {
			return r
		}
	}
	return nil
}

// cancelSide says which side of the order userID is: "buyer", "seller" or "".
func cancelSide(o *db.Order, userID uuid.UUID) string {
	switch {
	case o.BuyerID == userID:
		return "buyer"
	case o.Listing != nil && o.Listing.SellerID == userID:
		return "seller"
	}
	return ""
}

func otherSide(side string) string {
	if side == "buyer" {
		return "seller"
	}
	return "buyer"
}

// cancelParticipant loads the order and checks userID is its buyer or seller
// (not staff).
func (s *EscrowService) cancelParticipant(ctx context.Context, orderID, userID uuid.UUID) (*db.Order, string, error) {
	if s.authService != nil && s.authService.userIsStaff(userID) {
		return nil, "", ErrStaffCannotTrade
	}
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil {
		return nil, "", err
	}
	side := cancelSide(order, userID)
	if side == "" {
		return nil, "", errors.New("order not found")
	}
	return order, side, nil
}

func cancelRequestView(r *db.CancelRequest, o *db.Order, viewer uuid.UUID, now time.Time) *CancelRequestView {
	return &CancelRequestView{ID: r.ID, From: r.From, Mine: r.FromUserID == viewer, Note: r.Note,
		Status: effectiveCancelStatus(r, o, now), CreatedAt: r.CreatedAt, ExpiresAt: r.ExpiresAt}
}

// MutualCancelState returns the order's latest cancel request for its buyer
// or seller.
func (s *EscrowService) MutualCancelState(ctx context.Context, orderID, userID uuid.UUID, now time.Time) (*MutualCancelState, error) {
	_, side, err := s.cancelParticipant(ctx, orderID, userID)
	if err != nil {
		return nil, err
	}
	s.orderService.Mu.RLock()
	defer s.orderService.Mu.RUnlock()
	stored, ok := s.orderService.OrdersByID[orderID]
	if !ok {
		return nil, errors.New("order not found")
	}
	out := &MutualCancelState{}
	list := s.orderService.CancelRequests[orderID]
	if cancelWindowOpen(stored) {
		if n := len(list); n > 0 {
			out.Request = cancelRequestView(list[n-1], stored, userID, now)
		}
		mine := 0
		for _, r := range list {
			if r.From == side {
				mine++
			}
		}
		out.CanAsk = s.orderService.openCancelRequestLocked(stored, now) == nil && mine < maxCancelRequestsPerSide
	}
	return out, nil
}

// RequestMutualCancel asks the other side to cancel a paid order that hasn't
// been sent. The note is optional; contact details in it are hidden.
func (s *EscrowService) RequestMutualCancel(ctx context.Context, orderID, userID uuid.UUID, note string, now time.Time) (*MutualCancelState, error) {
	note = strings.Join(strings.Fields(note), " ")
	if utf8.RuneCountInString(note) > maxCancelRequestNote {
		return nil, ErrCancelRequestNote
	}
	if note != "" {
		note, _, _ = SanitizeTradeChatMessage(note)
	}
	order, side, err := s.cancelParticipant(ctx, orderID, userID)
	if err != nil {
		return nil, err
	}

	s.orderService.Mu.Lock()
	stored, ok := s.orderService.OrdersByID[orderID]
	if !ok {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if !cancelWindowOpen(stored) {
		s.orderService.Mu.Unlock()
		return nil, ErrCancelRequestState
	}
	if s.orderService.openCancelRequestLocked(stored, now) != nil {
		s.orderService.Mu.Unlock()
		return nil, ErrCancelRequestOpen
	}
	mine := 0
	for _, r := range s.orderService.CancelRequests[orderID] {
		if r.From == side {
			mine++
		}
	}
	if mine >= maxCancelRequestsPerSide {
		s.orderService.Mu.Unlock()
		return nil, ErrCancelRequestLimit
	}
	if s.orderService.CancelRequests == nil {
		s.orderService.CancelRequests = make(map[uuid.UUID][]*db.CancelRequest)
	}
	req := &db.CancelRequest{ID: uuid.New(), OrderID: orderID, From: side, FromUserID: userID, Note: note,
		Status: db.CancelRequestOpen, CreatedAt: now, ExpiresAt: now.Add(CancelRequestTTL)}
	s.orderService.CancelRequests[orderID] = append(s.orderService.CancelRequests[orderID], req)
	view := cancelRequestView(req, stored, userID, now)
	s.orderService.Mu.Unlock()

	other := s.cancelOtherParty(order, side)
	ev := s.cancelEvent(EventCancelRequested, order, other, side)
	ev.Text = note
	ev.SenderName = ev.SellerName
	if side == "buyer" {
		ev.SenderName = ""
		if asker, err := s.authService.GetUserByID(ctx, userID); err == nil {
			if f := strings.Fields(asker.Name); len(f) > 0 {
				ev.SenderName = f[0]
			}
		}
	}
	exp := req.ExpiresAt
	ev.ExpiresAt = &exp
	s.events.emit(ev)
	return &MutualCancelState{Request: view}, nil
}

// cancelOtherParty is the user on the other side of the order from side.
func (s *EscrowService) cancelOtherParty(o *db.Order, side string) uuid.UUID {
	if side == "buyer" {
		if o.Listing != nil {
			return o.Listing.SellerID
		}
		return uuid.Nil
	}
	return o.BuyerID
}

// cancelEvent is an order event for to, with the order's listing and the
// seller's public name attached.
func (s *EscrowService) cancelEvent(kind EventKind, order *db.Order, to uuid.UUID, reason string) Event {
	o := *order
	if listing, ok := s.orderService.listingService.lookup(o.ListingID); ok {
		o.Listing = listing
	}
	ev := orderEvent(kind, &o)
	ev.UserID = to
	ev.Reason = reason
	if o.Listing != nil && s.authService != nil {
		if seller, err := s.authService.GetUserByID(context.Background(), o.Listing.SellerID); err == nil {
			if pub := db.NewPublicSeller(seller); pub != nil {
				ev.SellerName = pub.DisplayName
			}
		}
	}
	return ev
}

// RespondMutualCancel is the other side answering the open request. Accepting
// cancels the order and refunds the buyer everything they paid, our fee
// included, with no strike; declining just closes the request. The order lock
// is held from the check to the state change, so accepting at the same moment
// the seller marks it sent lets exactly one through.
func (s *EscrowService) RespondMutualCancel(ctx context.Context, orderID, userID uuid.UUID, accept bool, now time.Time) (*MutualCancelResult, error) {
	order, _, err := s.cancelParticipant(ctx, orderID, userID)
	if err != nil {
		return nil, err
	}

	if !accept {
		s.orderService.Mu.Lock()
		stored, ok := s.orderService.OrdersByID[orderID]
		if !ok {
			s.orderService.Mu.Unlock()
			return nil, errors.New("order not found")
		}
		req := s.orderService.openCancelRequestLocked(stored, now)
		if req == nil {
			s.orderService.Mu.Unlock()
			return nil, ErrCancelRequestNone
		}
		if req.FromUserID == userID {
			s.orderService.Mu.Unlock()
			return nil, ErrCancelRequestOwn
		}
		req.Status, req.AnsweredAt = db.CancelRequestDeclined, &now
		asker := req.FromUserID
		s.orderService.Mu.Unlock()
		s.events.emit(s.cancelEvent(EventCancelRequestAnswered, order, asker, "declined"))
		return &MutualCancelResult{}, nil
	}

	var accepted *db.CancelRequest
	refunded, err := s.refundBuyer(ctx, orderID, true, "Cancelled by agreement before shipping", func(o *db.Order) error {
		if !cancelWindowOpen(o) {
			return ErrCancelRequestState
		}
		req := s.orderService.openCancelRequestLocked(o, now)
		if req == nil {
			return ErrCancelRequestNone
		}
		if req.FromUserID == userID {
			return ErrCancelRequestOwn
		}
		accepted = req
		o.CancelledAt = &now
		o.CancelReason = db.CancelReasonMutual
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.orderService.Mu.Lock()
	accepted.Status, accepted.AnsweredAt = db.CancelRequestAccepted, &now
	from := accepted.From
	s.orderService.Mu.Unlock()

	backOnSale := s.orderService.settleListingAfterSellerCancel(ctx, refunded, db.SellerCancelCantShip)

	refundedOrder := *refunded
	for _, to := range []uuid.UUID{order.BuyerID, s.cancelOtherParty(order, "buyer")} {
		if to == uuid.Nil {
			continue
		}
		ev := s.cancelEvent(EventOrderMutualCancelled, &refundedOrder, to, from)
		ev.ListingBackOnSale = backOnSale
		s.events.emit(ev)
	}
	out := refundedOrder
	return &MutualCancelResult{Order: &out, ListingBackOnSale: backOnSale}, nil
}

// WithdrawMutualCancel is the asker taking their request back.
func (s *EscrowService) WithdrawMutualCancel(ctx context.Context, orderID, userID uuid.UUID, now time.Time) error {
	order, side, err := s.cancelParticipant(ctx, orderID, userID)
	if err != nil {
		return err
	}
	s.orderService.Mu.Lock()
	stored, ok := s.orderService.OrdersByID[orderID]
	if !ok {
		s.orderService.Mu.Unlock()
		return errors.New("order not found")
	}
	req := s.orderService.openCancelRequestLocked(stored, now)
	if req == nil {
		s.orderService.Mu.Unlock()
		return ErrCancelRequestNone
	}
	if req.FromUserID != userID {
		s.orderService.Mu.Unlock()
		return ErrCancelRequestNotYours
	}
	req.Status, req.AnsweredAt = db.CancelRequestWithdrawn, &now
	s.orderService.Mu.Unlock()
	s.events.emit(s.cancelEvent(EventCancelRequestAnswered, order, s.cancelOtherParty(order, side), "withdrawn"))
	return nil
}

// SweepMutualCancels closes requests nobody answered in 24 hours (telling the
// asker) and requests whose order was sent, cancelled or disputed first
// (silently). It reports whether anything changed.
func (s *EscrowService) SweepMutualCancels(ctx context.Context, now time.Time) bool {
	type lapsed struct {
		order db.Order
		asker uuid.UUID
	}
	var expired []lapsed
	changed := false

	s.orderService.Mu.Lock()
	for orderID, list := range s.orderService.CancelRequests {
		o, ok := s.orderService.OrdersByID[orderID]
		for _, r := range list {
			if r.Status != db.CancelRequestOpen {
				continue
			}
			status := db.CancelRequestClosed
			if ok {
				status = effectiveCancelStatus(r, o, now)
			}
			if status == db.CancelRequestOpen {
				continue
			}
			r.Status, r.AnsweredAt = status, &now
			changed = true
			if status == db.CancelRequestExpired {
				expired = append(expired, lapsed{order: *o, asker: r.FromUserID})
			}
		}
	}
	s.orderService.Mu.Unlock()

	for i := range expired {
		s.events.emit(s.cancelEvent(EventCancelRequestAnswered, &expired[i].order, expired[i].asker, "expired"))
	}
	return changed
}

// RunMutualCancelSweeper runs SweepMutualCancels every interval until ctx ends.
func (s *EscrowService) RunMutualCancelSweeper(ctx context.Context, interval time.Duration, onUpdate func(context.Context) error) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if s.SweepMutualCancels(ctx, time.Now()) && onUpdate != nil {
				if err := onUpdate(ctx); err != nil {
					log.Printf("[CANCEL] save after sweep: %v", err)
				}
			}
		}
	}
}
