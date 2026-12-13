package services

import (
	"context"
	"encoding/base64"
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // Africa/Lagos on servers without a tz database

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// lagos is the time zone payout months and statement days are counted in.
// Nigeria has no daylight saving, so the fixed fallback is exact.
var lagos = func() *time.Location {
	if loc, err := time.LoadLocation("Africa/Lagos"); err == nil {
		return loc
	}
	return time.FixedZone("WAT", 60*60)
}()

// Payout history paging limits.
const (
	PayoutPageDefault = 20
	PayoutPageMax     = 50
)

var (
	ErrBadPayoutCursor = errors.New("this list has changed. Reload the page and try again")
	ErrBadPayoutFilter = errors.New("status must be all, paid, waiting or sending")
	ErrBadPayoutLimit  = errors.New("limit must be a number from 1 to 50")
)

// PayoutPageQuery asks for one page of a seller's payouts, newest first.
type PayoutPageQuery struct {
	Limit  int
	Cursor string // from the previous page's NextCursor; empty for the first page
	// Status is "all" (or empty), "paid" (completed), "waiting" (held or
	// failed) or "sending" (pending or processing).
	Status string
	// Query matches the order number as shown ("#B58F953A" or "b58f"), or the
	// payment reference, ignoring case.
	Query string
}

// PayoutMonth totals one calendar month (Lagos time) of the payouts that
// match the filter, across all pages.
type PayoutMonth struct {
	Month      string  `json:"month"` // "2026-12"
	PaidAmount float64 `json:"paidAmount"`
	Count      int     `json:"count"`
}

// PayoutPage is one page of payout history.
type PayoutPage struct {
	Payouts    []db.Payout `json:"payouts"`
	NextCursor string      `json:"nextCursor,omitempty"`
	// NeedsAction is every held or failed payout, whatever the filter or
	// page, so the wallet can keep them pinned. Only on the first page.
	NeedsAction []db.Payout   `json:"needsAction"`
	Months      []PayoutMonth `json:"months"`
}

// payoutCursor is the position of the last payout on a page.
type payoutCursor struct {
	at time.Time
	id string
}

func encodePayoutCursor(p db.Payout) string {
	raw := strconv.FormatInt(p.CreatedAt.UnixNano(), 10) + ":" + p.ID.String()
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodePayoutCursor(s string) (payoutCursor, error) {
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return payoutCursor{}, ErrBadPayoutCursor
	}
	nanos, id, ok := strings.Cut(string(raw), ":")
	if !ok {
		return payoutCursor{}, ErrBadPayoutCursor
	}
	n, err := strconv.ParseInt(nanos, 10, 64)
	if err != nil {
		return payoutCursor{}, ErrBadPayoutCursor
	}
	parsed, err := uuid.Parse(id)
	if err != nil {
		return payoutCursor{}, ErrBadPayoutCursor
	}
	return payoutCursor{at: time.Unix(0, n), id: parsed.String()}, nil
}

// payoutNewerFirst orders payouts newest first, then by ID, so the order is
// total and a cursor always points between two fixed neighbours.
func payoutNewerFirst(a, b db.Payout) bool {
	if !a.CreatedAt.Equal(b.CreatedAt) {
		return a.CreatedAt.After(b.CreatedAt)
	}
	return a.ID.String() > b.ID.String()
}

// after reports whether p comes after the cursor in newest-first order.
func (c payoutCursor) after(p db.Payout) bool {
	if !p.CreatedAt.Equal(c.at) {
		return p.CreatedAt.Before(c.at)
	}
	return p.ID.String() < c.id
}

func payoutNeedsAction(p db.Payout) bool {
	return p.Status == db.PayoutStatusHeld || p.Status == db.PayoutStatusFailed
}

func payoutStatusMatches(status string, p db.Payout) bool {
	switch status {
	case "", "all":
		return true
	case "paid":
		return p.Status == db.PayoutStatusCompleted
	case "waiting":
		return payoutNeedsAction(p)
	case "sending":
		return p.Status == db.PayoutStatusPending || p.Status == db.PayoutStatusProcessing
	}
	return false
}

// OrderNumber is the short order number the website shows: "#B58F953A".
func OrderNumber(id uuid.UUID) string {
	return "#" + strings.ToUpper(id.String()[:8])
}

func payoutQueryMatches(q string, p db.Payout) bool {
	q = strings.ToLower(strings.TrimSpace(q))
	if q == "" {
		return true
	}
	if strings.Contains(strings.ToLower(p.Reference), q) {
		return true
	}
	if p.OrderID != nil {
		short := strings.ToLower(OrderNumber(*p.OrderID)) // "#b58f953a"
		if strings.Contains(short, q) || strings.Contains(short, strings.TrimPrefix(q, "#")) {
			return true
		}
	}
	return false
}

func payoutMonth(p db.Payout) string {
	return p.CreatedAt.In(lagos).Format("2006-01")
}

// PayoutHistoryPage returns one page of the seller's payouts, newest first.
// Payouts that arrive while the seller pages are newer than the cursor, so
// they never shift or repeat the pages that follow.
func (s *PaymentService) PayoutHistoryPage(_ context.Context, sellerID uuid.UUID, q PayoutPageQuery) (*PayoutPage, error) {
	if q.Limit == 0 {
		q.Limit = PayoutPageDefault
	}
	if q.Limit < 1 || q.Limit > PayoutPageMax {
		return nil, ErrBadPayoutLimit
	}
	status := strings.ToLower(strings.TrimSpace(q.Status))
	switch status {
	case "", "all", "paid", "waiting", "sending":
	default:
		return nil, ErrBadPayoutFilter
	}
	var cursor *payoutCursor
	if q.Cursor != "" {
		c, err := decodePayoutCursor(q.Cursor)
		if err != nil {
			return nil, err
		}
		cursor = &c
	}

	// Copy the seller's payouts under the lock; everything else works on copies.
	s.mu.RLock()
	all := make([]db.Payout, 0, len(s.payouts[sellerID]))
	for _, p := range s.payouts[sellerID] {
		cp := *p
		cp.Deductions = append([]db.PayoutDeduction(nil), p.Deductions...)
		all = append(all, cp)
	}
	s.mu.RUnlock()
	sort.Slice(all, func(i, j int) bool { return payoutNewerFirst(all[i], all[j]) })

	page := &PayoutPage{Payouts: []db.Payout{}, NeedsAction: []db.Payout{}, Months: []PayoutMonth{}}
	matching := make([]db.Payout, 0, len(all))
	for _, p := range all {
		if cursor == nil && payoutNeedsAction(p) {
			page.NeedsAction = append(page.NeedsAction, p)
		}
		if payoutStatusMatches(status, p) && payoutQueryMatches(q.Query, p) {
			matching = append(matching, p)
		}
	}

	start := 0
	if cursor != nil {
		start = len(matching)
		for i, p := range matching {
			if cursor.after(p) {
				start = i
				break
			}
		}
	}
	end := start + q.Limit
	if end > len(matching) {
		end = len(matching)
	}
	page.Payouts = append(page.Payouts, matching[start:end]...)
	if end < len(matching) && end > start {
		page.NextCursor = encodePayoutCursor(matching[end-1])
	}

	// Totals for the months on this page, over every matching payout.
	onPage := map[string]bool{}
	for _, p := range page.Payouts {
		onPage[payoutMonth(p)] = true
	}
	totals := map[string]*PayoutMonth{}
	for _, p := range matching {
		m := payoutMonth(p)
		if !onPage[m] {
			continue
		}
		t := totals[m]
		if t == nil {
			t = &PayoutMonth{Month: m}
			totals[m] = t
		}
		t.Count++
		if p.Status == db.PayoutStatusCompleted {
			t.PaidAmount = db.RoundToKobo(t.PaidAmount + p.Amount)
		}
	}
	for _, t := range totals {
		page.Months = append(page.Months, *t)
	}
	sort.Slice(page.Months, func(i, j int) bool { return page.Months[i].Month > page.Months[j].Month })
	return page, nil
}
