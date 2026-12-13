package services

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// metricsFixture is every service the admin metrics read, empty.
type metricsFixture struct {
	auth       *AuthService
	listings   *ListingService
	orders     *OrderService
	escrow     *EscrowService
	disputes   *DisputeService
	kyc        *KYCService
	payments   *PaymentService
	support    *SupportService
	moderation *ModerationService
}

func newMetricsFixture() *metricsFixture {
	f := &metricsFixture{auth: NewAuthService()}
	f.listings = NewListingService(f.auth)
	f.orders = NewOrderService(f.listings, f.auth)
	f.escrow = NewEscrowService(f.orders, f.auth)
	f.disputes = NewDisputeService(f.orders, f.escrow, f.auth)
	f.kyc = NewKYCService(f.auth, NewSmileIDClient("", ""))
	f.payments = NewPaymentService("", f.escrow, f.orders, f.auth)
	f.support = NewSupportService()
	f.moderation = NewModerationService(f.auth, f.disputes, f.orders, f.kyc)
	f.moderation.SetListings(f.listings)
	f.moderation.SetMetricsSources(f.escrow, f.payments, f.support)
	return f
}

// paidOrder adds an order in a state, with an escrow deposit at paidAt.
func (f *metricsFixture) paidOrder(state db.EscrowState, total, fee float64, paidAt time.Time, category string) *db.Order {
	o := &db.Order{
		ID: uuid.New(), ListingID: uuid.New(), EscrowState: state, TotalAmount: total, PlatformFee: fee,
		// Created the day before it was paid: the day paid is what counts.
		CreatedAt: paidAt.Add(-24 * time.Hour), UpdatedAt: paidAt,
	}
	if category != "" {
		o.ListingSnapshot = &db.ListingSnapshot{Category: category}
	}
	f.orders.OrdersByID[o.ID] = o
	f.escrow.ledger[o.ID] = []db.EscrowTransaction{
		{ID: uuid.New(), OrderID: o.ID, TransactionType: db.EscrowTxDeposit, Amount: total, CreatedAt: paidAt},
		{ID: uuid.New(), OrderID: o.ID, TransactionType: db.EscrowTxPlatformFee, Amount: fee, CreatedAt: paidAt},
	}
	return o
}

func (f *metricsFixture) user(role db.UserRole, created time.Time) uuid.UUID {
	id := uuid.New()
	f.auth.UsersByID[id] = &db.User{ID: id, Role: role, Email: id.String() + "@example.com", CreatedAt: created}
	return id
}

func metricsDay(t *testing.T, m *AdminMetricsDTO, date string) AdminMetricsDay {
	t.Helper()
	for _, d := range m.Series {
		if d.Date == date {
			return d
		}
	}
	t.Fatalf("series has no day %s", date)
	return AdminMetricsDay{}
}

// The fixed "now" of these tests: Thursday 10 December 2026, 09:30 in Lagos.
// It is built in UTC on purpose: the service must turn it into Lagos time.
var metricsNow = time.Date(2026, 12, 10, 8, 30, 0, 0, time.UTC)

func wat(year int, month time.Month, day, hour, minute int) time.Time {
	return time.Date(year, month, day, hour, minute, 0, 0, testWAT)
}

func TestParseAdminMetricsRange(t *testing.T) {
	for raw, want := range map[string]string{"": "30d", "30d": "30d", " Today ": "today", "90D": "90d"} {
		if got, err := ParseAdminMetricsRange(raw); err != nil || got != want {
			t.Errorf("ParseAdminMetricsRange(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
	for _, raw := range []string{"7d", "year", "30"} {
		if _, err := ParseAdminMetricsRange(raw); !errors.Is(err, ErrBadMetricsRange) {
			t.Errorf("ParseAdminMetricsRange(%q) error = %v; want ErrBadMetricsRange", raw, err)
		}
	}
	if _, err := newMetricsFixture().moderation.GetAdminMetrics(context.Background(), "week", metricsNow); !errors.Is(err, ErrBadMetricsRange) {
		t.Errorf("GetAdminMetrics with a bad range: error = %v", err)
	}
}

func TestAdminMetricsWindowsAreLagosDays(t *testing.T) {
	cases := []struct {
		rangeKey                string
		from, prevFrom, prevTo  time.Time
		seriesDays              int
		firstSeries, lastSeries string
	}{
		{"today", wat(2026, 12, 10, 0, 0), wat(2026, 12, 9, 0, 0), wat(2026, 12, 9, 9, 30), 14, "2026-11-27", "2026-12-10"},
		{"30d", wat(2026, 11, 11, 0, 0), wat(2026, 10, 12, 0, 0), wat(2026, 11, 10, 9, 30), 30, "2026-11-11", "2026-12-10"},
		{"90d", wat(2026, 9, 12, 0, 0), wat(2026, 6, 14, 0, 0), wat(2026, 9, 11, 9, 30), 90, "2026-09-12", "2026-12-10"},
	}
	for _, c := range cases {
		m, err := newMetricsFixture().moderation.GetAdminMetrics(context.Background(), c.rangeKey, metricsNow)
		if err != nil {
			t.Fatalf("%s: %v", c.rangeKey, err)
		}
		if !m.From.Equal(c.from) || !m.To.Equal(metricsNow) || !m.PreviousFrom.Equal(c.prevFrom) || !m.PreviousTo.Equal(c.prevTo) {
			t.Errorf("%s: window %s..%s, previous %s..%s", c.rangeKey, m.From, m.To, m.PreviousFrom, m.PreviousTo)
		}
		if len(m.Series) != c.seriesDays || m.Series[0].Date != c.firstSeries || m.Series[len(m.Series)-1].Date != c.lastSeries {
			t.Errorf("%s: series of %d days, %s to %s", c.rangeKey, len(m.Series), m.Series[0].Date, m.Series[len(m.Series)-1].Date)
		}
		if m.Range != c.rangeKey || m.Timezone != "Africa/Lagos" || m.Currency != "NGN" || !m.GeneratedAt.Equal(metricsNow) {
			t.Errorf("%s: header %q %q %q %s", c.rangeKey, m.Range, m.Timezone, m.Currency, m.GeneratedAt)
		}
	}
}

func TestAdminMetricsSalesOrdersAndFees(t *testing.T) {
	f := newMetricsFixture()
	// 23:30 UTC on the 9th is 00:30 on the 10th in Lagos: it belongs to the 10th.
	f.paidOrder(db.EscrowStateFundsHeld, 100_000, 5_000, time.Date(2026, 12, 9, 23, 30, 0, 0, time.UTC), "phones")
	// 22:30 UTC on the 8th is 23:30 on the 8th in Lagos.
	f.paidOrder(db.EscrowStateInTransit, 50_000, 2_500, time.Date(2026, 12, 8, 22, 30, 0, 0, time.UTC), "Laptops ")
	completed := f.paidOrder(db.EscrowStateCompleted, 200_000, 5_000, wat(2026, 11, 20, 12, 0), "phones")
	done := wat(2026, 11, 25, 12, 0)
	completed.CompletedAt = &done
	f.paidOrder(db.EscrowStateInspectionPeriod, 30_000, 1_500, wat(2026, 12, 1, 10, 0), "")
	f.paidOrder(db.EscrowStateDisputed, 40_000, 2_000, wat(2026, 12, 2, 10, 0), "phones")
	f.paidOrder(db.EscrowStateRefunded, 10_000, 500, wat(2026, 12, 3, 10, 0), "tablets")

	// The period before: one order paid and completed in it, one paid on the
	// 10th of November but later in the day than "now", so outside it.
	earlier := f.paidOrder(db.EscrowStateCompleted, 70_000, 3_500, wat(2026, 10, 20, 12, 0), "phones")
	earlierDone := wat(2026, 10, 25, 12, 0)
	earlier.CompletedAt = &earlierDone
	f.paidOrder(db.EscrowStateCompleted, 999, 9, wat(2026, 11, 10, 15, 0), "phones").CompletedAt = &done

	// Never paid: not counted, even though it was created today.
	unpaid := &db.Order{ID: uuid.New(), EscrowState: db.EscrowStatePendingPayment, TotalAmount: 77_000, CreatedAt: wat(2026, 12, 10, 8, 0)}
	f.orders.OrdersByID[unpaid.ID] = unpaid
	// Cancelled, then charged late: the money never entered escrow.
	f.paidOrder(db.EscrowStateCancelled, 88_000, 0, wat(2026, 12, 5, 10, 0), "phones")
	// Paid, but with no ledger entry (older data): counted on the day created.
	legacy := &db.Order{ID: uuid.New(), EscrowState: db.EscrowStateFundsHeld, TotalAmount: 20_000, CreatedAt: wat(2026, 12, 4, 10, 0)}
	f.orders.OrdersByID[legacy.ID] = legacy

	m, err := f.moderation.GetAdminMetrics(context.Background(), "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}

	if m.Totals.Orders != 7 || m.Totals.SalesValue != 450_000 {
		t.Errorf("totals: %d orders worth %.2f; want 7 worth 450000", m.Totals.Orders, m.Totals.SalesValue)
	}
	// Two orders completed on 25 November, inside the period, though one of
	// them was paid outside it.
	if m.Totals.FeesEarned != 5_009 {
		t.Errorf("fees earned = %.2f; want 5009", m.Totals.FeesEarned)
	}
	if m.Previous.Orders != 1 || m.Previous.SalesValue != 70_000 || m.Previous.FeesEarned != 3_500 {
		t.Errorf("previous: %d orders worth %.2f, fees %.2f", m.Previous.Orders, m.Previous.SalesValue, m.Previous.FeesEarned)
	}

	if d := metricsDay(t, m, "2026-12-10"); d.Orders != 1 || d.SalesValue != 100_000 {
		t.Errorf("10 Dec: %+v", d)
	}
	if d := metricsDay(t, m, "2026-12-09"); d.Orders != 0 || d.SalesValue != 0 {
		t.Errorf("9 Dec: %+v", d)
	}
	if d := metricsDay(t, m, "2026-12-08"); d.Orders != 1 || d.SalesValue != 50_000 {
		t.Errorf("8 Dec: %+v", d)
	}
	if d := metricsDay(t, m, "2026-12-04"); d.Orders != 1 || d.SalesValue != 20_000 {
		t.Errorf("4 Dec (no ledger entry): %+v", d)
	}
	if d := metricsDay(t, m, "2026-12-05"); d.Orders != 0 {
		t.Errorf("5 Dec (cancelled order): %+v", d)
	}

	want := AdminMetricsStages{AwaitingShipment: 2, Shipped: 1, BuyerChecking: 1, InDispute: 1, CompletedInRange: 2}
	if m.Stages != want {
		t.Errorf("stages = %+v; want %+v", m.Stages, want)
	}

	// Categories: phones 100k + 200k + 40k, laptops 50k (trimmed and
	// lower-cased), "other" for the two without one, tablets 10k.
	wantCategories := []AdminMetricsCategory{
		{"phones", 340_000, 3}, {"laptops", 50_000, 1}, {"other", 50_000, 2}, {"tablets", 10_000, 1},
	}
	if len(m.TopCategories) != len(wantCategories) {
		t.Fatalf("top categories = %+v", m.TopCategories)
	}
	for i, c := range wantCategories {
		if m.TopCategories[i] != c {
			t.Errorf("category %d = %+v; want %+v", i, m.TopCategories[i], c)
		}
	}
}

func TestAdminMetricsCategoryFallsBackToTheListing(t *testing.T) {
	f := newMetricsFixture()
	o := f.paidOrder(db.EscrowStateFundsHeld, 60_000, 3_000, wat(2026, 12, 9, 12, 0), "")
	f.listings.ListingsByID[o.ListingID] = &db.Listing{ID: o.ListingID, Category: "consoles"}

	m, err := f.moderation.GetAdminMetrics(context.Background(), "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}
	if len(m.TopCategories) != 1 || m.TopCategories[0] != (AdminMetricsCategory{"consoles", 60_000, 1}) {
		t.Errorf("top categories = %+v", m.TopCategories)
	}
}

func TestAdminMetricsTodayComparesWithYesterdaySoFar(t *testing.T) {
	f := newMetricsFixture()
	f.paidOrder(db.EscrowStateFundsHeld, 10_000, 500, wat(2026, 12, 10, 8, 0), "phones")
	f.paidOrder(db.EscrowStateFundsHeld, 20_000, 500, wat(2026, 12, 9, 9, 0), "phones")  // yesterday, before 09:30
	f.paidOrder(db.EscrowStateFundsHeld, 40_000, 500, wat(2026, 12, 9, 18, 0), "phones") // yesterday, after 09:30
	f.user(db.RoleBuyer, wat(2026, 12, 10, 1, 0))
	f.user(db.RoleSeller, wat(2026, 12, 9, 8, 0))

	m, err := f.moderation.GetAdminMetrics(context.Background(), "today", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}
	if m.Totals.Orders != 1 || m.Totals.SalesValue != 10_000 || m.Totals.NewUsers != 1 || m.Totals.NewBuyers != 1 {
		t.Errorf("today: %+v", m.Totals)
	}
	if m.Previous.Orders != 1 || m.Previous.SalesValue != 20_000 || m.Previous.NewSellers != 1 {
		t.Errorf("yesterday so far: %+v", m.Previous)
	}
	// The chart still shows the whole of yesterday.
	if d := metricsDay(t, m, "2026-12-09"); d.Orders != 2 || d.SalesValue != 60_000 || d.NewSellers != 1 {
		t.Errorf("9 Dec: %+v", d)
	}
}

func TestAdminMetricsPeopleDisputesAndRates(t *testing.T) {
	f := newMetricsFixture()
	f.user(db.RoleBuyer, wat(2026, 12, 10, 0, 15))
	f.user(db.RoleBuyer, wat(2026, 12, 1, 9, 0))
	f.user(db.RoleSeller, wat(2026, 12, 1, 23, 59))
	f.user(db.RoleAdmin, wat(2026, 12, 1, 9, 0))   // staff are left out
	f.user(db.RoleSupport, wat(2026, 12, 1, 9, 0)) // staff are left out
	f.user(db.RoleSeller, wat(2026, 10, 20, 9, 0)) // previous period
	f.user(db.RoleBuyer, wat(2026, 9, 1, 9, 0))    // before both
	f.user(db.RoleBuyer, wat(2026, 12, 10, 12, 0)) // after "now"

	for i := 0; i < 4; i++ {
		f.paidOrder(db.EscrowStateFundsHeld, 10_000, 500, wat(2026, 12, 2+i, 10, 0), "phones")
	}
	f.paidOrder(db.EscrowStateCompleted, 10_000, 500, wat(2026, 10, 20, 10, 0), "phones")
	f.paidOrder(db.EscrowStateCompleted, 10_000, 500, wat(2026, 10, 21, 10, 0), "phones")

	dispute := func(status db.DisputeStatus, created time.Time) *db.Dispute {
		d := &db.Dispute{ID: uuid.New(), OrderID: uuid.New(), Status: status, CreatedAt: created}
		f.disputes.DisputesByID[d.ID] = d
		return d
	}
	overdue := wat(2026, 12, 9, 12, 0)
	notYet := wat(2026, 12, 11, 12, 0)
	dispute(db.DisputeStatusSellerReview, wat(2026, 12, 8, 14, 0)).SellerResponseDeadline = &overdue
	dispute(db.DisputeStatusEvidenceCollection, wat(2026, 12, 9, 14, 0)).EvidenceDeadline = &notYet
	dispute(db.DisputeStatusAdminMediation, wat(2026, 9, 2, 14, 0)) // oldest open, before both periods; past its 7-day ruling deadline
	dispute(db.DisputeStatusResolved, wat(2026, 12, 3, 14, 0))      // opened in the period, no longer in the queue
	dispute(db.DisputeStatusResolved, wat(2026, 10, 22, 14, 0))     // previous period

	m, err := f.moderation.GetAdminMetrics(context.Background(), "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}

	if m.Totals.NewUsers != 3 || m.Totals.NewBuyers != 2 || m.Totals.NewSellers != 1 {
		t.Errorf("new people: %+v", m.Totals)
	}
	if m.Previous.NewUsers != 1 || m.Previous.NewSellers != 1 {
		t.Errorf("new people before: %+v", m.Previous)
	}
	if d := metricsDay(t, m, "2026-12-01"); d.NewUsers != 2 || d.NewBuyers != 1 || d.NewSellers != 1 {
		t.Errorf("1 Dec: %+v", d)
	}
	if d := metricsDay(t, m, "2026-12-10"); d.NewUsers != 1 {
		t.Errorf("10 Dec counts someone who joins later today: %+v", d)
	}

	if m.Totals.DisputesOpened != 3 || m.Totals.DisputeRate == nil || *m.Totals.DisputeRate != 0.75 {
		t.Errorf("disputes: %d opened, rate %v; want 3 and 0.75", m.Totals.DisputesOpened, m.Totals.DisputeRate)
	}
	if m.Previous.DisputesOpened != 1 || m.Previous.DisputeRate == nil || *m.Previous.DisputeRate != 0.5 {
		t.Errorf("disputes before: %d opened, rate %v; want 1 and 0.5", m.Previous.DisputesOpened, m.Previous.DisputeRate)
	}
	if d := metricsDay(t, m, "2026-12-08"); d.DisputesOpened != 1 {
		t.Errorf("8 Dec: %+v", d)
	}

	q := m.Queues.Disputes
	if q.Count != 3 || q.PastDeadline == nil || *q.PastDeadline != 2 ||
		q.OldestWaitingSince == nil || !q.OldestWaitingSince.Equal(wat(2026, 9, 2, 14, 0)) {
		t.Errorf("disputes queue = %+v (past deadline %v)", q, q.PastDeadline)
	}
}

func TestAdminMetricsRatesAreLeftOutWithNothingToDivideBy(t *testing.T) {
	m, err := newMetricsFixture().moderation.GetAdminMetrics(context.Background(), "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}
	if m.Totals.DisputeRate != nil || m.Totals.IdentityPassRate != nil || m.Previous.DisputeRate != nil {
		t.Errorf("rates with no orders or checks: %+v", m.Totals)
	}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var decoded struct {
		Totals        map[string]any `json:"totals"`
		TopCategories []any          `json:"topCategories"`
		Queues        map[string]map[string]any
	}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if _, ok := decoded.Totals["disputeRate"]; ok {
		t.Error("disputeRate should be left out of the JSON when no order was paid")
	}
	if decoded.TopCategories == nil {
		t.Error("topCategories should be [] rather than null")
	}
	for name, field := range map[string]string{"disputes": "pastDeadline", "payouts": "amountHeld", "support": "unassigned"} {
		if v, ok := decoded.Queues[name][field]; !ok || v != float64(0) {
			t.Errorf("queues.%s.%s = %v; want 0", name, field, v)
		}
	}
}

func TestAdminMetricsIdentityPassRateAndQueue(t *testing.T) {
	f := newMetricsFixture()
	staff := uuid.New()
	inRange := wat(2026, 12, 2, 10, 0)
	check := func(status db.KYCStatus, created time.Time, reviewedBy *uuid.UUID, ref, metadata string) *db.UserVerification {
		return &db.UserVerification{
			ID: uuid.New(), ProviderRef: ref, Status: status, ReviewedBy: reviewedBy,
			Metadata: []byte(metadata), CreatedAt: created, UpdatedAt: created,
		}
	}
	add := func(checks ...*db.UserVerification) uuid.UUID {
		id := f.user(db.RoleSeller, wat(2026, 9, 1, 9, 0))
		for _, c := range checks {
			c.UserID = id
		}
		f.kyc.Verifications[id] = checks
		return id
	}
	submitted := `{"captureSubmittedAt":"2026-12-02T10:00:00Z"}`

	add(check(db.KYCApproved, inRange, nil, "job_1", ""))                                                   // passed first time
	add(check(db.KYCApproved, inRange, nil, "job_2", ""))                                                   // passed first time
	add(check(db.KYCRejected, inRange, nil, "job_3", ""), check(db.KYCApproved, inRange, nil, "job_4", "")) // failed first, passed second
	add(check(db.KYCApproved, inRange, &staff, "job_5", ""))                                                // a person approved it
	add(check(db.KYCPending, inRange, nil, "job_6", ""), check(db.KYCApproved, inRange, nil, "job_7", ""))  // abandoned session, then passed
	add(check(db.KYCPending, inRange, nil, "reverify_x", ""), check(db.KYCApproved, inRange, nil, "job_8", ""))
	add(check(db.KYCApproved, wat(2026, 10, 20, 10, 0), nil, "job_9", "")) // previous period
	waitingSince := wat(2026, 12, 9, 15, 0)
	add(check(db.KYCManualReviewRequired, waitingSince, nil, "job_10", ""))      // in the queue; not finished
	add(check(db.KYCPending, wat(2026, 12, 10, 9, 0), nil, "job_11", submitted)) // sent to Smile ID; shown in the queue
	add(check(db.KYCPending, wat(2026, 12, 10, 9, 10), nil, "job_12", ""))       // never finished: not in the queue

	m, err := f.moderation.GetAdminMetrics(context.Background(), "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}
	// Six first checks finished in the period; four passed with no staff review.
	if m.Totals.IdentityChecksFinished != 6 || m.Totals.IdentityPassRate == nil {
		t.Fatalf("identity: %d finished, rate %v", m.Totals.IdentityChecksFinished, m.Totals.IdentityPassRate)
	}
	if got, want := *m.Totals.IdentityPassRate, 4.0/6.0; got != want {
		t.Errorf("identity pass rate = %v; want %v", got, want)
	}
	if m.Previous.IdentityChecksFinished != 1 || m.Previous.IdentityPassRate == nil || *m.Previous.IdentityPassRate != 1 {
		t.Errorf("identity before: %+v", m.Previous)
	}

	// The queue is the list the identity page shows.
	q := m.Queues.Identity
	if want := len(f.kyc.ListPendingReviews(context.Background())); q.Count != want || q.Count != 2 {
		t.Errorf("identity queue count = %d; the review list has %d; want 2", q.Count, want)
	}
	if q.OldestWaitingSince == nil || !q.OldestWaitingSince.Equal(waitingSince) {
		t.Errorf("identity queue oldest = %v; want %s", q.OldestWaitingSince, waitingSince)
	}
}

func TestAdminMetricsPayoutSupportAndReportQueues(t *testing.T) {
	f := newMetricsFixture()
	ctx := context.Background()
	orderID := uuid.New()
	seller := uuid.New()
	payout := func(status db.PayoutStatus, amount float64, created time.Time) *db.Payout {
		return &db.Payout{ID: uuid.New(), SellerID: seller, OrderID: &orderID, Amount: amount, Status: status, CreatedAt: created, UpdatedAt: created}
	}
	f.payments.payouts[seller] = []*db.Payout{
		payout(db.PayoutStatusFailed, 200_000, wat(2026, 12, 8, 10, 0)),
		payout(db.PayoutStatusHeld, 30_000.5, wat(2026, 12, 7, 10, 0)),
		payout(db.PayoutStatusPending, 500_000, wat(2026, 12, 1, 10, 0)),   // on its way
		payout(db.PayoutStatusCompleted, 900_000, wat(2026, 12, 1, 10, 0)), // done
	}
	refund := &db.Refund{ID: uuid.New(), OrderID: orderID, Amount: 15_000, Status: db.RefundStatusFailed, CreatedAt: wat(2026, 12, 9, 10, 0)}
	f.payments.refunds[refund.ID] = refund

	ticket := func(number, status, assignedTo string, created time.Time, waiting *time.Time) {
		f.support.ticketsByNumber[number] = &db.SupportTicket{
			ID: uuid.New(), TicketNumber: number, SessionID: "session-" + number, Status: status,
			AssignedTo: assignedTo, CreatedAt: created, UpdatedAt: created, WaitingSince: waiting,
		}
	}
	waiting := wat(2026, 12, 9, 20, 0)
	ticket("SP-1", SupportStatusOpen, "", wat(2026, 12, 9, 8, 0), &waiting)
	ticket("SP-2", SupportStatusOpen, "", wat(2026, 12, 10, 8, 0), nil)
	ticket("SP-3", SupportStatusOpen, uuid.NewString(), wat(2026, 12, 10, 9, 0), nil)
	ticket("SP-4", SupportStatusAnswered, "", wat(2026, 12, 1, 8, 0), nil)
	ticket("SP-5", SupportStatusClosed, "", wat(2026, 12, 1, 8, 0), nil)

	reportAt := wat(2026, 12, 6, 9, 0)
	for i, status := range []db.ReportStatus{db.ReportStatusOpen, db.ReportStatusOpen, db.ReportStatusDismissed} {
		id := uuid.New()
		f.moderation.reportsByID[id] = &db.Report{ID: id, Status: status, CreatedAt: reportAt.Add(time.Duration(i) * time.Hour)}
	}

	m, err := f.moderation.GetAdminMetrics(ctx, "30d", metricsNow)
	if err != nil {
		t.Fatalf("GetAdminMetrics: %v", err)
	}

	p := m.Queues.Payouts
	if p.Count != 3 || p.AmountHeld == nil || *p.AmountHeld != 245_000.5 ||
		p.OldestWaitingSince == nil || !p.OldestWaitingSince.Equal(wat(2026, 12, 7, 10, 0)) {
		t.Errorf("payouts queue = %+v (held %v)", p, p.AmountHeld)
	}
	// The count is the payouts page's "needs attention" count.
	if want := f.payments.MoneyQueueView(ctx).Counts.NeedsAttention; p.Count != want {
		t.Errorf("payouts queue count = %d; the payouts page says %d", p.Count, want)
	}

	s := m.Queues.Support
	if s.Count != 3 || s.Unassigned == nil || *s.Unassigned != 2 ||
		s.OldestWaitingSince == nil || !s.OldestWaitingSince.Equal(waiting) {
		t.Errorf("support queue = %+v (unassigned %v)", s, s.Unassigned)
	}
	if want := len(f.support.ListTickets(ctx, SupportStatusOpen)); s.Count != want {
		t.Errorf("support queue count = %d; the inbox has %d open", s.Count, want)
	}

	r := m.Queues.Reports
	if r.Count != 2 || r.OldestWaitingSince == nil || !r.OldestWaitingSince.Equal(reportAt) {
		t.Errorf("reports queue = %+v", r)
	}
}

// The metrics work with only the services the summary needs (as some tests
// and tools build the moderation service), and with none at all.
func TestAdminMetricsWithMissingServices(t *testing.T) {
	for _, service := range []*ModerationService{
		NewModerationService(NewAuthService(), nil, nil, nil),
		NewModerationService(nil, nil, nil, nil),
	} {
		m, err := service.GetAdminMetrics(context.Background(), "today", metricsNow)
		if err != nil {
			t.Fatalf("GetAdminMetrics: %v", err)
		}
		if len(m.Series) != 14 || m.Totals.Orders != 0 || m.Queues.Disputes.Count != 0 {
			t.Errorf("empty metrics = %+v", m)
		}
	}
}
