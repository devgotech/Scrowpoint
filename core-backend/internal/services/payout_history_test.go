package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Times are built in explicit zones, never time.Local, so CI's UTC clock
// gives the same months as a machine in Lagos.
var testWAT = time.FixedZone("WAT", 60*60)

func addTestPayout(f *moneyFixture, p db.Payout) db.Payout {
	f.t.Helper()
	if p.ID == uuid.Nil {
		p.ID = uuid.New()
	}
	p.SellerID = f.seller.ID
	if p.Currency == "" {
		p.Currency = "NGN"
	}
	f.payments.mu.Lock()
	cp := p
	f.payments.payouts[f.seller.ID] = append(f.payments.payouts[f.seller.ID], &cp)
	f.payments.mu.Unlock()
	return p
}

func TestPayoutHistoryPagesNewestFirstWithAStableCursor(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	base := time.Date(2026, 11, 1, 12, 0, 0, 0, testWAT)
	for i := 0; i < 25; i++ {
		addTestPayout(f, db.Payout{Amount: 1000, Status: db.PayoutStatusCompleted, Reference: "SP-" + uuid.NewString()[:6], CreatedAt: base.Add(time.Duration(i) * time.Hour)})
	}
	// Two at the same instant: the ID breaks the tie.
	same := base.Add(-time.Hour)
	addTestPayout(f, db.Payout{Amount: 1, Status: db.PayoutStatusCompleted, CreatedAt: same})
	addTestPayout(f, db.Payout{Amount: 1, Status: db.PayoutStatusCompleted, CreatedAt: same})

	first, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Payouts) != 10 || first.NextCursor == "" {
		t.Fatalf("first page = %d items, cursor %q", len(first.Payouts), first.NextCursor)
	}
	if !first.Payouts[0].CreatedAt.Equal(base.Add(24 * time.Hour)) {
		t.Fatalf("not newest first: %v", first.Payouts[0].CreatedAt)
	}

	// A payout arriving between pages must not shift or repeat later pages.
	addTestPayout(f, db.Payout{Amount: 5, Status: db.PayoutStatusPending, CreatedAt: base.Add(48 * time.Hour)})

	seen := map[uuid.UUID]bool{}
	for _, p := range first.Payouts {
		seen[p.ID] = true
	}
	cursor := first.NextCursor
	total := len(first.Payouts)
	for cursor != "" {
		page, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Limit: 10, Cursor: cursor})
		if err != nil {
			t.Fatal(err)
		}
		if len(page.NeedsAction) != 0 {
			t.Fatal("needsAction should only come with the first page")
		}
		for _, p := range page.Payouts {
			if seen[p.ID] {
				t.Fatalf("payout %s repeated", p.ID)
			}
			seen[p.ID] = true
			if p.Amount == 5 {
				t.Fatal("a newer payout leaked into a later page")
			}
		}
		total += len(page.Payouts)
		cursor = page.NextCursor
	}
	if total != 27 {
		t.Fatalf("paged through %d payouts, want 27", total)
	}

	if _, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Cursor: "not-a-cursor"}); !errors.Is(err, ErrBadPayoutCursor) {
		t.Fatalf("bad cursor = %v", err)
	}
	if _, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Limit: 51}); !errors.Is(err, ErrBadPayoutLimit) {
		t.Fatalf("limit 51 = %v", err)
	}
	if _, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Status: "lost"}); !errors.Is(err, ErrBadPayoutFilter) {
		t.Fatalf("bad status = %v", err)
	}
}

func TestPayoutHistoryFiltersPinsAndTotalsMonths(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	orderID := uuid.MustParse("b58f953a-1111-4222-8333-444455556666")
	// 23:30 WAT on 30 Nov is 22:30 UTC: November in Lagos, whatever the
	// machine's zone.
	lateNov := time.Date(2026, 11, 30, 22, 30, 0, 0, time.UTC)
	dec := time.Date(2026, 12, 3, 9, 0, 0, 0, testWAT)
	addTestPayout(f, db.Payout{Amount: 100000, Status: db.PayoutStatusCompleted, Reference: "SP-PAID-1", CreatedAt: lateNov})
	addTestPayout(f, db.Payout{Amount: 200000, Status: db.PayoutStatusCompleted, Reference: "SP-PAID-2", CreatedAt: dec, OrderID: &orderID})
	addTestPayout(f, db.Payout{Amount: 50000, Status: db.PayoutStatusProcessing, Reference: "SP-SEND-1", CreatedAt: dec.Add(time.Hour)})
	held := addTestPayout(f, db.Payout{Amount: 70000, Status: db.PayoutStatusHeld, Reference: "SP-HELD-1", CreatedAt: lateNov.Add(-48 * time.Hour)})
	failed := addTestPayout(f, db.Payout{Amount: 30000, Status: db.PayoutStatusFailed, Reference: "SP-FAIL-1", CreatedAt: dec.Add(2 * time.Hour)})

	page, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.NeedsAction) != 2 || page.NeedsAction[0].ID != failed.ID || page.NeedsAction[1].ID != held.ID {
		t.Fatalf("needsAction = %+v", page.NeedsAction)
	}
	// Page holds the two newest (both December); the month total covers all
	// December payouts, not just this page's.
	if len(page.Months) != 1 || page.Months[0] != (PayoutMonth{Month: "2026-12", PaidAmount: 200000, Count: 3}) {
		t.Fatalf("months = %+v", page.Months)
	}

	all, _ := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Limit: 50})
	if len(all.Months) != 2 || all.Months[1] != (PayoutMonth{Month: "2026-11", PaidAmount: 100000, Count: 2}) {
		t.Fatalf("months = %+v", all.Months)
	}

	for status, want := range map[string]int{"paid": 2, "waiting": 2, "sending": 1, "all": 5} {
		p, err := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Status: status})
		if err != nil || len(p.Payouts) != want {
			t.Errorf("status %s: %d payouts (%v), want %d", status, len(p.Payouts), err, want)
		}
		if len(p.NeedsAction) != 2 {
			t.Errorf("status %s: needsAction should ignore the filter", status)
		}
	}
	for _, q := range []string{"#B58F953A", "b58f", "sp-paid-2"} {
		p, _ := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Query: q})
		if len(p.Payouts) != 1 || p.Payouts[0].Reference != "SP-PAID-2" {
			t.Errorf("q=%q found %d", q, len(p.Payouts))
		}
	}
	if p, _ := f.payments.PayoutHistoryPage(f.ctx, f.seller.ID, PayoutPageQuery{Query: "nothing"}); len(p.Payouts) != 0 || len(p.Months) != 0 {
		t.Fatalf("no match = %+v", p)
	}
}
