package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Real money out (M3, M4).
//
// Sellers are paid per order, automatically: when escrow ends in their favour
// the order records SellerPayoutAmount, and the sweep transfers it through
// Paystack to their verified bank account. No balance is held for them to
// withdraw. Buyers are refunded through Paystack to the card or bank they paid
// with, for the BuyerRefundAmount the refund or split recorded.
//
// The sweep is idempotent: one payout and one refund per order, each claimed
// under s.mu before Paystack is called. Results arrive by webhook
// (transfer.*, refund.*) and, if a webhook is missed, by asking Paystack.
//
// Without a Paystack key, payouts and refunds wait as "held". In development
// with ALLOW_DEV_MOCK_PAYMENTS=true they complete at once with a TEST
// reference, so the flow can be tried end to end.

const (
	// paystackCheckAfter is how long a transfer or refund can stay
	// processing before we ask Paystack about it.
	paystackCheckAfter = 10 * time.Minute
)

// ErrPayoutsAutomatic answers the old "withdraw" request: there is no balance
// to withdraw from any more.
var ErrPayoutsAutomatic = errors.New("payouts are automatic now: each completed order is sent to your bank account")

// Reasons shown to the seller on a held or failed payout.
const (
	reasonNeedsKYC      = "Verify your identity so we can pay you."
	reasonStaffAccount  = "This is a staff account, and staff accounts aren't paid out."
	reasonRecoveryHold  = "Payouts are paused for a few days after your account was recovered."
	reasonNoAccount     = "Add a bank account in your name or your verified business's name so we can pay you."
	reasonReaddAccount  = "Add your bank account again so we can pay you (we need to re-check it with Paystack)."
	reasonAccountReview = "Your bank account is waiting for our review."
	reasonNotSwitchedOn = "Payouts aren't switched on yet. Our team has been told."
	reasonNoPayment     = "No Paystack payment was found for this order, so it must be refunded by hand."
)

func (s *PaymentService) devMockMoney() bool {
	return !s.hasLivePaystackKey() && !strings.EqualFold(os.Getenv("ENV"), "production") &&
		os.Getenv("ALLOW_DEV_MOCK_PAYMENTS") == "true"
}

// paystackError is a refusal from Paystack (it answered, and said no).
type paystackError struct {
	status  int
	message string
}

func (e *paystackError) Error() string { return "Paystack: " + e.message }

// paystackCall sends a request to Paystack and decodes data into out. A
// network failure returns a plain error; a refusal returns *paystackError.
func (s *PaymentService) paystackCall(ctx context.Context, method, path string, body, out any) error {
	var reader io.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(s.paystackAPIURLOrDefault(), "/")+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.paystackSecret)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := s.httpClient
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	var envelope struct {
		Status  bool            `json:"status"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		if res.StatusCode >= 500 {
			return fmt.Errorf("Paystack HTTP %d", res.StatusCode)
		}
		return &paystackError{status: res.StatusCode, message: http.StatusText(res.StatusCode)}
	}
	if res.StatusCode >= 500 {
		return fmt.Errorf("Paystack HTTP %d: %s", res.StatusCode, envelope.Message)
	}
	if res.StatusCode >= 300 || !envelope.Status {
		msg := envelope.Message
		if msg == "" {
			msg = http.StatusText(res.StatusCode)
		}
		return &paystackError{status: res.StatusCode, message: msg}
	}
	if out != nil && len(envelope.Data) > 0 {
		return json.Unmarshal(envelope.Data, out)
	}
	return nil
}

// createTransferRecipient registers a bank account with Paystack so money can
// be sent to it, and returns its recipient code.
func (s *PaymentService) createTransferRecipient(ctx context.Context, accountName, accountNumber, bankCode string) (string, error) {
	var data struct {
		RecipientCode string `json:"recipient_code"`
	}
	err := s.paystackCall(ctx, http.MethodPost, "/transferrecipient", map[string]any{
		"type": "nuban", "name": accountName, "account_number": accountNumber,
		"bank_code": bankCode, "currency": "NGN",
	}, &data)
	if err != nil {
		return "", err
	}
	if data.RecipientCode == "" {
		return "", errors.New("Paystack returned no recipient code")
	}
	return data.RecipientCode, nil
}

func koboOf(naira float64) int64 { return int64(math.Round(naira * 100)) }

func shortRef(id uuid.UUID) string { return strings.ToUpper(id.String()[:8]) }

// payoutForOrderLocked finds the payout for an order. The caller holds s.mu.
func (s *PaymentService) payoutForOrderLocked(orderID uuid.UUID) *db.Payout {
	for _, list := range s.payouts {
		for _, p := range list {
			if p.OrderID != nil && *p.OrderID == orderID {
				return p
			}
		}
	}
	return nil
}

func (s *PaymentService) payoutByIDLocked(id uuid.UUID) *db.Payout {
	for _, list := range s.payouts {
		for _, p := range list {
			if p.ID == id {
				return p
			}
		}
	}
	return nil
}

func (s *PaymentService) payoutByReferenceLocked(ref string) *db.Payout {
	for _, list := range s.payouts {
		for _, p := range list {
			if p.Reference == ref {
				return p
			}
		}
	}
	return nil
}

func (s *PaymentService) refundForOrderLocked(orderID uuid.UUID) *db.Refund {
	for _, r := range s.refunds {
		if r.OrderID == orderID {
			return r
		}
	}
	return nil
}

// fundedPaymentLocked is the Paystack charge that paid for an order.
func (s *PaymentService) fundedPaymentLocked(orderID uuid.UUID) *db.Payment {
	for _, p := range s.payments {
		if p.OrderID == orderID && p.Status == db.PaymentStatusFunded {
			return p
		}
	}
	return nil
}

func orderSeller(o db.Order) uuid.UUID {
	if o.Listing != nil {
		return o.Listing.SellerID
	}
	return uuid.Nil
}

// SweepMoney cancels checkouts left unpaid for 24 hours, queues payouts and
// refunds for settled orders, sends what can be sent, and checks on anything
// Paystack hasn't answered. It reports whether anything changed.
func (s *PaymentService) SweepMoney(ctx context.Context, now time.Time) bool {
	changed := s.cancelLapsedCheckouts(ctx, now)
	if s.queueSettlements(now) {
		changed = true
	}
	if s.sendPayouts(ctx, now) {
		changed = true
	}
	if s.sendRefunds(ctx, now) {
		changed = true
	}
	return changed
}

// RunMoneySweeper runs SweepMoney every interval until ctx ends.
func (s *PaymentService) RunMoneySweeper(ctx context.Context, interval time.Duration, onUpdate func(context.Context) error) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if s.SweepMoney(ctx, time.Now()) && onUpdate != nil {
				if err := onUpdate(ctx); err != nil {
					log.Printf("[PAYOUT] save after sweep: %v", err)
				}
			}
		}
	}
}

// queueSettlements creates the one payout and one refund each settled order
// is owed.
func (s *PaymentService) queueSettlements(now time.Time) bool {
	orders := s.orderService.snapshotOrders()
	ids := make([]uuid.UUID, 0, len(orders))
	for id := range orders {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return orders[ids[i]].CreatedAt.Before(orders[ids[j]].CreatedAt) })
	// Disputes are read before s.mu is taken (the dispute service has its own lock).
	recharges := s.courierRechargeCandidates(orders)

	s.mu.Lock()
	changed := false
	for _, id := range ids {
		o := orders[id]
		if o.SellerPayoutAmount > 0 && s.payoutForOrderLocked(o.ID) == nil {
			if seller := orderSeller(o); seller != uuid.Nil {
				orderID := o.ID
				s.payouts[seller] = append(s.payouts[seller], &db.Payout{
					ID: uuid.New(), SellerID: seller, OrderID: &orderID, Amount: o.SellerPayoutAmount,
					Currency: strings.ToUpper(o.Currency), Status: db.PayoutStatusPending,
					Reference: "SP-PO-" + shortRef(o.ID) + "-0", CreatedAt: now, UpdatedAt: now,
				})
				changed = true
			}
		}
		if o.BuyerRefundAmount > 0 && s.refundForOrderLocked(o.ID) == nil {
			r := &db.Refund{
				ID: uuid.New(), OrderID: o.ID, BuyerID: o.BuyerID, Amount: o.BuyerRefundAmount,
				Currency: strings.ToUpper(o.Currency), IncludesFee: o.RefundIncludesFee,
				Status: db.RefundStatusPending, CreatedAt: now, UpdatedAt: now,
			}
			s.refunds[r.ID] = r
			changed = true
		}
	}
	if s.collectReturnCostsLocked(now) {
		changed = true
	}
	rechargeEvents, opened := s.openCourierRechargesLocked(recharges, now)
	if opened {
		changed = true
	}
	if s.collectCourierRechargesLocked(now) {
		changed = true
	}
	s.mu.Unlock()
	// Tell the sellers once the lock is released, as return costs do.
	for _, ev := range rechargeEvents {
		s.events.emit(ev)
	}
	return changed
}

// payoutTarget is where a seller's payout can go, or why it can't.
type payoutTarget struct {
	method    db.SavedPaymentMethod
	recipient string
	reason    string
}

// payoutTargetFor picks the account a seller's payout goes to at now, or says
// why it has to wait. Pending and held payouts bind no account until they're
// sent, so removing or switching accounts changes where they go.
func (s *PaymentService) payoutTargetFor(ctx context.Context, sellerID uuid.UUID, now time.Time) payoutTarget {
	seller, err := s.authService.GetUserByID(ctx, sellerID)
	if err != nil {
		return payoutTarget{reason: reasonNoAccount}
	}
	s.authService.Mu.RLock()
	kyc, staff := seller.KYCStatus, db.IsStaffRole(seller.Role)
	s.authService.Mu.RUnlock()
	if staff {
		// Staff accounts are never paid out. Held, an admin sees why.
		return payoutTarget{reason: reasonStaffAccount}
	}
	if kyc != db.KYCApproved {
		return payoutTarget{reason: reasonNeedsKYC}
	}
	if s.authService.PayoutRecoveryHold(sellerID) != nil {
		return payoutTarget{reason: reasonRecoveryHold}
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	var chosen *db.SavedPaymentMethod
	reviewing := false
	for _, m := range s.paymentMethods[sellerID] {
		if m.DeletedAt != nil || m.Type != db.PaymentMethodTypeBank {
			continue
		}
		if m.NameMatchStatus == PayoutNameReview {
			reviewing = true
		}
		if !payoutAccountUsable(m) {
			continue
		}
		if chosen == nil || m.IsDefault {
			chosen = m
		}
	}
	if chosen == nil {
		if reviewing {
			return payoutTarget{reason: reasonAccountReview}
		}
		return payoutTarget{reason: reasonNoAccount}
	}
	if payoutAccountHeld(chosen, now) {
		// A new or newly default account: the first payout to it waits.
		return payoutTarget{method: *chosen, reason: reasonNewAccountHold(*chosen.PayoutHoldUntil)}
	}
	if s.devMockMoney() {
		return payoutTarget{method: *chosen}
	}
	if !s.hasLivePaystackKey() {
		return payoutTarget{method: *chosen, reason: reasonNotSwitchedOn}
	}
	recipient := s.recipientCodes[chosen.ID]
	if recipient == "" {
		return payoutTarget{method: *chosen, reason: reasonReaddAccount}
	}
	return payoutTarget{method: *chosen, recipient: recipient}
}

// sendPayouts sends pending and held payouts, retries a failed one once the
// seller's bank account changes, and checks on transfers Paystack hasn't
// confirmed.
func (s *PaymentService) sendPayouts(ctx context.Context, now time.Time) bool {
	s.mu.RLock()
	var due []db.Payout
	for _, list := range s.payouts {
		for _, p := range list {
			if p.OrderID == nil && p.ReturnCostID == nil {
				continue // a withdrawal from before automatic payouts
			}
			switch p.Status {
			case db.PayoutStatusPending, db.PayoutStatusHeld, db.PayoutStatusFailed, db.PayoutStatusProcessing:
				due = append(due, *p)
			}
		}
	}
	s.mu.RUnlock()

	changed := false
	for _, p := range due {
		if p.Status == db.PayoutStatusProcessing {
			if now.Sub(p.UpdatedAt) >= paystackCheckAfter && s.checkTransfer(ctx, p, now) {
				changed = true
			}
			continue
		}
		if s.sendPayout(ctx, p, now) {
			changed = true
		}
	}
	return changed
}

func (s *PaymentService) sendPayout(ctx context.Context, p db.Payout, now time.Time) bool {
	target := s.payoutTargetFor(ctx, p.SellerID, now)
	if target.reason == "" && !s.hasLivePaystackKey() && !s.devMockMoney() {
		target.reason = reasonNotSwitchedOn
	}
	if p.Status == db.PayoutStatusFailed && (target.reason != "" || target.recipient == p.RecipientCode) {
		// A failed transfer is tried again only on a different account (or by an admin).
		return false
	}
	if target.reason != "" {
		return s.holdPayout(p.ID, target, now)
	}

	// Claim it: a new reference per attempt, so Paystack never sees a reused one.
	s.mu.Lock()
	stored := s.payoutByIDLocked(p.ID)
	if stored == nil || stored.Status != p.Status || !stored.UpdatedAt.Equal(p.UpdatedAt) {
		s.mu.Unlock()
		return false
	}
	before := *stored
	stored.Attempts++
	stored.Reference = payoutReference(*stored, stored.Attempts)
	stored.Status = db.PayoutStatusProcessing
	stored.FailureReason = ""
	methodID := target.method.ID
	stored.PaymentMethodID = &methodID
	stored.Account = target.method.MaskedDetails
	stored.RecipientCode = target.recipient
	stored.UpdatedAt = now
	claimed := *stored
	s.mu.Unlock()

	if s.devMockMoney() {
		s.finishPayout(claimed.Reference, "success", "TEST_TRF_"+shortRef(claimed.ID), "", now)
		return true
	}

	if err := s.saveBeforeSending(ctx); err != nil {
		s.mu.Lock()
		if stored := s.payoutByIDLocked(claimed.ID); stored != nil && stored.Reference == claimed.Reference && stored.Status == db.PayoutStatusProcessing {
			*stored = before
		}
		s.mu.Unlock()
		log.Printf("[PAYOUT] not sending %s: couldn't save it first: %v", claimed.Reference, err)
		return false
	}

	var data struct {
		Status       string `json:"status"`
		TransferCode string `json:"transfer_code"`
		Reference    string `json:"reference"`
	}
	err := s.paystackCall(ctx, http.MethodPost, "/transfer", map[string]any{
		"source": "balance", "amount": koboOf(claimed.Amount), "recipient": claimed.RecipientCode,
		"reference": claimed.Reference, "currency": "NGN",
		"reason": payoutTransferReason(claimed),
	}, &data)
	var refused *paystackError
	switch {
	case errors.As(err, &refused):
		log.Printf("[PAYOUT] Paystack refused transfer %s: %s", claimed.Reference, sanitizeForLog(refused.message))
		s.finishPayout(claimed.Reference, "failed", "", "Paystack refused the transfer: "+refused.message, now)
	case err != nil:
		// Unknown whether it went: stay processing and ask Paystack later.
		log.Printf("[PAYOUT] transfer %s: %v (will check with Paystack)", claimed.Reference, err)
	default:
		s.finishPayout(claimed.Reference, data.Status, data.TransferCode, "", now)
	}
	return true
}

func (s *PaymentService) holdPayout(id uuid.UUID, target payoutTarget, now time.Time) bool {
	s.mu.Lock()
	stored := s.payoutByIDLocked(id)
	if stored == nil || (stored.Status == db.PayoutStatusHeld && stored.FailureReason == target.reason) {
		s.mu.Unlock()
		return false
	}
	stored.Status = db.PayoutStatusHeld
	stored.FailureReason = target.reason
	stored.UpdatedAt = now
	held := *stored
	s.mu.Unlock()
	log.Printf("[PAYOUT] Payout %s for order %s held: %s", held.ID, held.OrderID, held.FailureReason)
	if target.reason != reasonNotSwitchedOn {
		s.events.emit(payoutEvent(EventPayoutHeld, held, target.method))
	}
	return true
}

func payoutEvent(kind EventKind, p db.Payout, account db.SavedPaymentMethod) Event {
	if account.MaskedDetails == "" {
		account.MaskedDetails = p.Account
	}
	account.UserID = p.SellerID
	return Event{Kind: kind, Payout: &p, Account: &account, Reason: p.FailureReason}
}

// finishPayout applies a transfer status from Paystack (the transfer call, a
// webhook or a check). It is safe to call more than once.
func (s *PaymentService) finishPayout(reference, status, transferCode, reason string, now time.Time) bool {
	s.mu.Lock()
	stored := s.payoutByReferenceLocked(reference)
	if stored == nil {
		s.mu.Unlock()
		return false
	}
	if transferCode != "" {
		stored.GatewayTransferCode = transferCode
	}
	var emit EventKind
	switch strings.ToLower(status) {
	case "success":
		if stored.Status == db.PayoutStatusCompleted {
			s.mu.Unlock()
			return false
		}
		stored.Status = db.PayoutStatusCompleted
		stored.FailureReason = ""
		stored.PaidAt = &now
		s.markReturnCostRepaidLocked(stored, now)
		// Paid once, the account is trusted: no more holds on it.
		if stored.PaymentMethodID != nil {
			for _, m := range s.paymentMethods[stored.SellerID] {
				if m.ID == *stored.PaymentMethodID && m.TrustedAt == nil {
					trustLocked(m, now)
				}
			}
		}
		emit = EventPayoutSent
	case "failed", "reversed", "abandoned", "rejected", "blocked":
		if stored.Status == db.PayoutStatusFailed {
			s.mu.Unlock()
			return false
		}
		if reason == "" {
			reason = "Your bank didn't accept the payout (" + strings.ToLower(status) + "). Check your bank details or add another account; we'll try again."
		}
		stored.Status = db.PayoutStatusFailed
		stored.FailureReason = reason
		stored.PaidAt = nil
		emit = EventPayoutFailed
	case "otp":
		stored.Status = db.PayoutStatusFailed
		stored.FailureReason = "The transfer is waiting on our side. Our team has been told."
		log.Printf("[PAYOUT] Transfer %s needs an OTP: turn off OTP for transfers in the Paystack dashboard, then retry it", sanitizeForLog(reference))
	default: // pending, received, queued, processing
		stored.Status = db.PayoutStatusProcessing
	}
	stored.UpdatedAt = now
	done := *stored
	var account db.SavedPaymentMethod
	if done.PaymentMethodID != nil {
		for _, m := range s.paymentMethods[done.SellerID] {
			if m.ID == *done.PaymentMethodID {
				account = *m
			}
		}
	}
	s.mu.Unlock()
	if emit != "" {
		log.Printf("[PAYOUT] Payout %s (%s) %s", done.ID, sanitizeForLog(reference), done.Status)
		s.events.emit(payoutEvent(emit, done, account))
	}
	return true
}

// checkTransfer asks Paystack what happened to a transfer we didn't hear back
// about. A transfer Paystack never received goes back to pending.
func (s *PaymentService) checkTransfer(ctx context.Context, p db.Payout, now time.Time) bool {
	if s.devMockMoney() || !s.hasLivePaystackKey() {
		return false
	}
	var data struct {
		Status       string `json:"status"`
		TransferCode string `json:"transfer_code"`
	}
	err := s.paystackCall(ctx, http.MethodGet, "/transfer/verify/"+url.PathEscape(p.Reference), nil, &data)
	var refused *paystackError
	if errors.As(err, &refused) && refused.status == http.StatusNotFound {
		s.mu.Lock()
		defer s.mu.Unlock()
		if stored := s.payoutByIDLocked(p.ID); stored != nil && stored.Status == db.PayoutStatusProcessing && stored.Reference == p.Reference {
			stored.Status = db.PayoutStatusPending
			stored.UpdatedAt = now
			return true
		}
		return false
	}
	if err != nil {
		log.Printf("[PAYOUT] check transfer %s: %v", p.Reference, err)
		s.touchPayout(p.ID, now) // wait another interval before asking again
		return false
	}
	if !s.finishPayout(p.Reference, data.Status, data.TransferCode, "", now) {
		s.touchPayout(p.ID, now)
	}
	return true
}

func (s *PaymentService) touchPayout(id uuid.UUID, now time.Time) {
	s.mu.Lock()
	if stored := s.payoutByIDLocked(id); stored != nil {
		stored.UpdatedAt = now
	}
	s.mu.Unlock()
}

// sendRefunds sends pending refunds and checks on ones Paystack hasn't
// confirmed. Failed and held refunds wait for an admin.
func (s *PaymentService) sendRefunds(ctx context.Context, now time.Time) bool {
	s.mu.RLock()
	var due []db.Refund
	for _, r := range s.refunds {
		if r.Status == db.RefundStatusPending || r.Status == db.RefundStatusProcessing {
			due = append(due, *r)
		}
	}
	s.mu.RUnlock()
	changed := false
	for _, r := range due {
		if r.Status == db.RefundStatusProcessing {
			if now.Sub(r.UpdatedAt) >= paystackCheckAfter && s.checkRefund(ctx, r, now) {
				changed = true
			}
			continue
		}
		if s.sendRefund(ctx, r, now) {
			changed = true
		}
	}
	return changed
}

func (s *PaymentService) setRefund(id uuid.UUID, apply func(r *db.Refund)) *db.Refund {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.refunds[id]
	if !ok {
		return nil
	}
	apply(r)
	copied := *r
	return &copied
}

func (s *PaymentService) sendRefund(ctx context.Context, r db.Refund, now time.Time) bool {
	s.mu.Lock()
	stored, ok := s.refunds[r.ID]
	if !ok || stored.Status != db.RefundStatusPending {
		s.mu.Unlock()
		return false
	}
	payment := s.fundedPaymentLocked(r.OrderID)
	if payment == nil && !s.devMockMoney() {
		stored.Status, stored.FailureReason, stored.UpdatedAt = db.RefundStatusHeld, reasonNoPayment, now
		s.mu.Unlock()
		log.Printf("[REFUND] Refund %s for order %s held: %s", r.ID, r.OrderID, reasonNoPayment)
		return true
	}
	if !s.hasLivePaystackKey() && !s.devMockMoney() {
		if stored.FailureReason == reasonNotSwitchedOn {
			s.mu.Unlock()
			return false
		}
		stored.FailureReason, stored.UpdatedAt = reasonNotSwitchedOn, now
		s.mu.Unlock()
		return true
	}
	before := *stored
	stored.Status = db.RefundStatusProcessing
	stored.Attempts++
	stored.Reference = refundReference(stored.ID, stored.Attempts)
	stored.FailureReason = ""
	stored.UpdatedAt = now
	if payment != nil {
		stored.TransactionReference = payment.GatewayReference
	}
	claimed := *stored
	s.mu.Unlock()

	if s.devMockMoney() {
		s.finishRefund(claimed.ID, "processed", "TEST_RFD_"+shortRef(claimed.ID), "", now)
		return true
	}
	if err := s.saveBeforeSending(ctx); err != nil {
		s.setRefund(claimed.ID, func(stored *db.Refund) {
			if stored.Reference == claimed.Reference && stored.Status == db.RefundStatusProcessing {
				*stored = before
			}
		})
		log.Printf("[REFUND] not sending %s: couldn't save it first: %v", claimed.Reference, err)
		return false
	}
	s.postRefund(ctx, claimed, now)
	return true
}

// refundReference is our Paystack reference for a refund attempt.
func refundReference(id uuid.UUID, attempt int) string {
	return fmt.Sprintf("SP-RF-%s-%d", shortRef(id), attempt)
}

// postRefund asks Paystack for the refund under its reference. Sending the
// same reference again is safe: Paystack answers 409 and we look it up.
func (s *PaymentService) postRefund(ctx context.Context, claimed db.Refund, now time.Time) {
	var data struct {
		ID     json.Number `json:"id"`
		Status string      `json:"status"`
	}
	err := s.paystackCall(ctx, http.MethodPost, "/refund", map[string]any{
		"transaction": claimed.TransactionReference, "amount": koboOf(claimed.Amount), "currency": "NGN",
		"reference":     claimed.Reference,
		"merchant_note": "Scrowpoint order #" + shortRef(claimed.OrderID),
	}, &data)
	var refused *paystackError
	switch {
	case errors.As(err, &refused) && refused.status == http.StatusConflict:
		// Already created under this reference (an earlier try we never heard back from).
		s.lookUpRefund(ctx, claimed, now)
	case errors.As(err, &refused):
		log.Printf("[REFUND] Paystack refused refund %s: %s", claimed.Reference, sanitizeForLog(refused.message))
		s.finishRefund(claimed.ID, "failed", "", "Paystack refused the refund: "+refused.message, now)
	case err != nil:
		// Unknown whether it went: stay "sending" and look it up by reference later.
		log.Printf("[REFUND] refund %s: %v (will check with Paystack)", claimed.Reference, err)
	default:
		s.finishRefund(claimed.ID, data.Status, data.ID.String(), "", now)
	}
}

// lookUpRefund finds a refund at Paystack by our reference and applies its
// status. It reports whether Paystack has it.
func (s *PaymentService) lookUpRefund(ctx context.Context, r db.Refund, now time.Time) (found bool) {
	var list []struct {
		ID     json.Number `json:"id"`
		Status string      `json:"status"`
	}
	if err := s.paystackCall(ctx, http.MethodGet, "/refund?reference="+url.QueryEscape(r.Reference), nil, &list); err != nil {
		log.Printf("[REFUND] look up refund %s: %v", r.Reference, err)
		s.setRefund(r.ID, func(stored *db.Refund) { stored.UpdatedAt = now })
		return true // unknown: don't resend, ask again later
	}
	if len(list) == 0 {
		return false
	}
	s.finishRefund(r.ID, list[0].Status, list[0].ID.String(), "", now)
	return true
}

// finishRefund applies a refund status from Paystack.
func (s *PaymentService) finishRefund(id uuid.UUID, status, gatewayID, reason string, now time.Time) bool {
	var changed bool
	done := s.setRefund(id, func(r *db.Refund) {
		if gatewayID != "" {
			r.GatewayRefundID = gatewayID
		}
		switch strings.ToLower(status) {
		case "processed", "success":
			changed = r.Status != db.RefundStatusCompleted
			r.Status = db.RefundStatusCompleted
			r.FailureReason = ""
			if r.ProcessedAt == nil {
				r.ProcessedAt = &now
			}
		case "failed", "reversed":
			changed = r.Status != db.RefundStatusFailed
			if reason == "" {
				reason = "Paystack couldn't complete the refund."
			}
			r.Status = db.RefundStatusFailed
			r.FailureReason = reason
		default: // pending, processing, needs-attention
			changed = r.Status != db.RefundStatusProcessing
			r.Status = db.RefundStatusProcessing
		}
		r.UpdatedAt = now
	})
	if done != nil && changed {
		log.Printf("[REFUND] Refund %s for order %s %s", done.ID, done.OrderID, done.Status)
	}
	return done != nil
}

func (s *PaymentService) checkRefund(ctx context.Context, r db.Refund, now time.Time) bool {
	if s.devMockMoney() || !s.hasLivePaystackKey() {
		return false
	}
	if r.GatewayRefundID == "" {
		if r.Reference == "" {
			return false
		}
		// We never heard back about this attempt. If Paystack has it, take its
		// status; if not, it never arrived, so send it again under the same
		// reference (Paystack won't create it twice).
		if s.lookUpRefund(ctx, r, now) {
			return true
		}
		if err := s.saveBeforeSending(ctx); err != nil {
			return false
		}
		s.postRefund(ctx, r, now)
		s.setRefund(r.ID, func(stored *db.Refund) {
			if stored.Status == db.RefundStatusProcessing && stored.UpdatedAt.Before(now) {
				stored.UpdatedAt = now
			}
		})
		return true
	}
	var data struct {
		Status string `json:"status"`
	}
	if err := s.paystackCall(ctx, http.MethodGet, "/refund/"+url.PathEscape(r.GatewayRefundID), nil, &data); err != nil {
		log.Printf("[REFUND] check refund %s: %v", r.ID, err)
		s.setRefund(r.ID, func(stored *db.Refund) { stored.UpdatedAt = now })
		return false
	}
	return s.finishRefund(r.ID, data.Status, "", "", now)
}

// handleMoneyWebhook applies Paystack transfer and refund events. It reports
// whether the event was one of those.
func (s *PaymentService) handleMoneyWebhook(payload []byte) (bool, error) {
	var event struct {
		Event string `json:"event"`
		Data  struct {
			Reference            string      `json:"reference"`
			TransferCode         string      `json:"transfer_code"`
			Status               string      `json:"status"`
			Reason               string      `json:"reason"`
			TransactionReference string      `json:"transaction_reference"`
			ID                   json.Number `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(payload, &event); err != nil {
		return false, nil
	}
	now := time.Now()
	switch event.Event {
	case "transfer.success", "transfer.failed", "transfer.reversed":
		status := strings.TrimPrefix(event.Event, "transfer.")
		if !s.finishPayout(event.Data.Reference, status, event.Data.TransferCode, "", now) {
			s.mu.RLock()
			known := s.payoutByReferenceLocked(event.Data.Reference) != nil
			s.mu.RUnlock()
			if !known {
				return true, fmt.Errorf("transfer reference %s is not recognized", event.Data.Reference)
			}
		}
		return true, nil
	case "refund.processed", "refund.failed", "refund.pending", "refund.processing":
		ref := event.Data.TransactionReference
		s.mu.RLock()
		var refundID uuid.UUID
		for _, r := range s.refunds {
			if ref != "" && r.TransactionReference == ref {
				refundID = r.ID
			}
		}
		s.mu.RUnlock()
		if refundID == uuid.Nil {
			return true, fmt.Errorf("refund for transaction %s is not recognized", ref)
		}
		s.finishRefund(refundID, strings.TrimPrefix(event.Event, "refund."), event.Data.ID.String(), "", now)
		return true, nil
	}
	return false, nil
}

// --- Admin -----------------------------------------------------------------

// MoneyQueue is what admins see: every per-order payout and refund, newest first.
type MoneyQueue struct {
	Payouts []db.Payout `json:"payouts"`
	Refunds []db.Refund `json:"refunds"`
}

func (s *PaymentService) MoneyQueue() MoneyQueue {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := MoneyQueue{Payouts: []db.Payout{}, Refunds: []db.Refund{}}
	for _, list := range s.payouts {
		for _, p := range list {
			if p.OrderID != nil || p.ReturnCostID != nil {
				out.Payouts = append(out.Payouts, *p)
			}
		}
	}
	for _, r := range s.refunds {
		out.Refunds = append(out.Refunds, *r)
	}
	sort.Slice(out.Payouts, func(i, j int) bool { return out.Payouts[i].CreatedAt.After(out.Payouts[j].CreatedAt) })
	sort.Slice(out.Refunds, func(i, j int) bool { return out.Refunds[i].CreatedAt.After(out.Refunds[j].CreatedAt) })
	return out
}

var ErrNothingToRetry = errors.New("only a failed or held payout or refund can be retried")

// RetryPayout puts a failed or held payout back in the queue (after the
// cause is fixed, e.g. OTP turned off or the Paystack balance topped up).
func (s *PaymentService) RetryPayout(adminID, id uuid.UUID) (*db.Payout, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.payoutByIDLocked(id)
	if p == nil || (p.OrderID == nil && p.ReturnCostID == nil) {
		return nil, errors.New("payout not found")
	}
	if p.SellerID == adminID {
		return nil, ErrOwnMoney
	}
	if p.Status != db.PayoutStatusFailed && p.Status != db.PayoutStatusHeld {
		return nil, ErrNothingToRetry
	}
	now := time.Now()
	p.Status = db.PayoutStatusPending
	p.RecipientCode = ""
	p.UpdatedAt = now
	p.RetriedBy, p.RetriedAt = &adminID, &now
	log.Printf("[PAYOUT] Admin %s retried payout %s", adminID, id)
	copied := *p
	return &copied, nil
}

// RetryRefund puts a failed or held refund back in the queue.
func (s *PaymentService) RetryRefund(adminID, id uuid.UUID) (*db.Refund, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.refunds[id]
	if !ok {
		return nil, errors.New("refund not found")
	}
	if r.BuyerID == adminID {
		return nil, ErrOwnMoney
	}
	if r.Status != db.RefundStatusFailed && r.Status != db.RefundStatusHeld {
		return nil, ErrNothingToRetry
	}
	now := time.Now()
	r.Status = db.RefundStatusPending
	r.UpdatedAt = now
	r.RetriedBy, r.RetriedAt = &adminID, &now
	log.Printf("[REFUND] Admin %s retried refund %s", adminID, id)
	copied := *r
	return &copied, nil
}

// RefundForOrder is the buyer-facing refund status of an order, if any.
func (s *PaymentService) RefundForOrder(orderID uuid.UUID) *db.Refund {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if r := s.refundForOrderLocked(orderID); r != nil {
		copied := *r
		return &copied
	}
	return nil
}
