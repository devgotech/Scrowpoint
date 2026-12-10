package services

import (
	"context"
	"sort"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// RecentPaidLimit is how many completed payouts and refunds the admin queue
// shows; everything that isn't completed is always shown.
const RecentPaidLimit = 50

// MoneyQueueItem is one row of the admin payout queue: a payout to a seller
// or a refund to a buyer, with who it's for and which order.
type MoneyQueueItem struct {
	// Kind is "payout", "refund", or "return_cost" (paying a buyer back the
	// return delivery cost a seller owed).
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	OrderID  uuid.UUID `json:"orderId"`
	Amount   float64   `json:"amount"`
	Currency string    `json:"currency"`
	// Status is pending, processing, completed, failed or held.
	Status    string `json:"status"`
	Reference string `json:"reference,omitempty"`
	// Account is where a payout goes ("GTBank •••• 4821"); refunds go back
	// to the buyer's card or bank.
	Account       string `json:"account,omitempty"`
	FailureReason string `json:"failureReason,omitempty"`
	Attempts      int    `json:"attempts"`
	// IncludesFee is set on refunds that give back the buyer's fees too.
	IncludesFee bool `json:"includesFee,omitempty"`
	// Gross and Deducted are set on a seller payout that had a return cost
	// taken out of it.
	Gross    float64 `json:"gross,omitempty"`
	Deducted float64 `json:"deducted,omitempty"`

	// The seller (payouts) or buyer (refunds).
	PersonName  string `json:"personName"`
	PersonEmail string `json:"personEmail,omitempty"`
	Gadget      string `json:"gadget,omitempty"`

	RetriedByName string     `json:"retriedByName,omitempty"`
	RetriedAt     *time.Time `json:"retriedAt,omitempty"`
	// DoneAt is when it was paid or refunded.
	DoneAt    *time.Time `json:"doneAt,omitempty"`
	CreatedAt time.Time  `json:"createdAt"`
	UpdatedAt time.Time  `json:"updatedAt"`
}

// MoneyQueueCounts sums the queue up.
type MoneyQueueCounts struct {
	// NeedsAttention is failed and held items: an admin may have to act.
	NeedsAttention int `json:"needsAttention"`
	// InFlight is pending and processing items: on their way.
	InFlight  int `json:"inFlight"`
	Completed int `json:"completed"`
}

// MoneyQueueView is GET /api/admin/payouts.
type MoneyQueueView struct {
	Items  []MoneyQueueItem `json:"items"`
	Counts MoneyQueueCounts `json:"counts"`
}

// Money queue groups, in the order the admin sees them.
const (
	moneyAttention = iota
	moneyInFlight
	moneyCompleted
)

func moneyGroup(status string) int {
	switch status {
	case string(db.PayoutStatusFailed), string(db.PayoutStatusHeld):
		return moneyAttention
	case string(db.PayoutStatusCompleted):
		return moneyCompleted
	default:
		return moneyInFlight
	}
}

// MoneyQueueView lists payouts and refunds for admins: those needing
// attention first (oldest first, they've waited longest), then those on
// their way, then the most recent completed ones.
func (s *PaymentService) MoneyQueueView(ctx context.Context) MoneyQueueView {
	raw := s.MoneyQueue()
	items := make([]MoneyQueueItem, 0, len(raw.Payouts)+len(raw.Refunds))
	s.mu.RLock()
	costOrders := map[uuid.UUID]uuid.UUID{}
	for id, c := range s.returnCosts {
		costOrders[id] = c.OrderID
	}
	s.mu.RUnlock()
	for _, p := range raw.Payouts {
		kind, orderID := "payout", uuid.Nil
		if p.OrderID != nil {
			orderID = *p.OrderID
		}
		if p.ReturnCostID != nil {
			kind, orderID = "return_cost", costOrders[*p.ReturnCostID]
		}
		deducted := 0.0
		for _, d := range p.Deductions {
			deducted += d.Amount
		}
		items = append(items, MoneyQueueItem{
			Kind: kind, ID: p.ID, OrderID: orderID, Amount: p.Amount, Currency: p.Currency,
			Gross: p.Gross, Deducted: roundNaira(deducted),
			Status: string(p.Status), Reference: p.Reference, Account: p.Account,
			FailureReason: p.FailureReason, Attempts: p.Attempts,
			DoneAt: p.PaidAt, CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt, RetriedAt: p.RetriedAt,
			PersonName: s.personName(ctx, p.SellerID), PersonEmail: s.personEmail(ctx, p.SellerID),
			RetriedByName: s.staffName(ctx, p.RetriedBy),
		})
	}
	for _, r := range raw.Refunds {
		items = append(items, MoneyQueueItem{
			Kind: "refund", ID: r.ID, OrderID: r.OrderID, Amount: r.Amount, Currency: r.Currency,
			Status: string(r.Status), Reference: r.Reference, FailureReason: r.FailureReason,
			Attempts: r.Attempts, IncludesFee: r.IncludesFee,
			DoneAt: r.ProcessedAt, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt, RetriedAt: r.RetriedAt,
			PersonName: s.personName(ctx, r.BuyerID), PersonEmail: s.personEmail(ctx, r.BuyerID),
			RetriedByName: s.staffName(ctx, r.RetriedBy),
		})
	}

	var counts MoneyQueueCounts
	for _, it := range items {
		switch moneyGroup(it.Status) {
		case moneyAttention:
			counts.NeedsAttention++
		case moneyInFlight:
			counts.InFlight++
		default:
			counts.Completed++
		}
	}

	sort.SliceStable(items, func(i, j int) bool {
		gi, gj := moneyGroup(items[i].Status), moneyGroup(items[j].Status)
		if gi != gj {
			return gi < gj
		}
		if gi == moneyCompleted {
			if !items[i].UpdatedAt.Equal(items[j].UpdatedAt) {
				return items[i].UpdatedAt.After(items[j].UpdatedAt)
			}
		} else if !items[i].CreatedAt.Equal(items[j].CreatedAt) {
			return items[i].CreatedAt.Before(items[j].CreatedAt)
		}
		// Same moment (one sweep handles several rows at one timestamp):
		// fall back to the id so the order never changes between refreshes.
		return items[i].ID.String() < items[j].ID.String()
	})

	// Keep every open item and only the most recent completed ones.
	kept := items[:0]
	completed := 0
	for _, it := range items {
		if moneyGroup(it.Status) == moneyCompleted {
			if completed >= RecentPaidLimit {
				continue
			}
			completed++
		}
		kept = append(kept, it)
	}

	for i := range kept {
		kept[i].Gadget = s.orderGadget(ctx, kept[i].OrderID)
		if kept[i].Currency == "" {
			kept[i].Currency = "NGN"
		}
	}
	return MoneyQueueView{Items: kept, Counts: counts}
}

// OpenMoneyItems is every payout and refund that isn't completed, for the
// admin dashboard's change check, and how many need attention.
func (s *PaymentService) OpenMoneyItems() (open []string, attention int) {
	raw := s.MoneyQueue()
	add := func(kind string, id uuid.UUID, status string, updated time.Time) {
		if moneyGroup(status) == moneyCompleted {
			return
		}
		if moneyGroup(status) == moneyAttention {
			attention++
		}
		open = append(open, kind+"|"+id.String()+"|"+status+"|"+updated.UTC().Format(time.RFC3339Nano))
	}
	for _, p := range raw.Payouts {
		add("payout", p.ID, string(p.Status), p.UpdatedAt)
	}
	for _, r := range raw.Refunds {
		add("refund", r.ID, string(r.Status), r.UpdatedAt)
	}
	return open, attention
}

func (s *PaymentService) personName(ctx context.Context, id uuid.UUID) string {
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, id); err == nil && u.Name != "" {
			return u.Name
		}
	}
	return "Unknown user"
}

func (s *PaymentService) personEmail(ctx context.Context, id uuid.UUID) string {
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, id); err == nil {
			return u.Email
		}
	}
	return ""
}

func (s *PaymentService) staffName(ctx context.Context, id *uuid.UUID) string {
	if id == nil {
		return ""
	}
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, *id); err == nil && u.Name != "" {
			return u.Name
		}
	}
	return "An admin"
}

func (s *PaymentService) orderGadget(ctx context.Context, orderID uuid.UUID) string {
	if s.orderService == nil {
		return ""
	}
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil || order.Listing == nil {
		return ""
	}
	return gadgetName(order.Listing)
}
