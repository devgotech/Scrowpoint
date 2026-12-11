package services

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"
	_ "time/tzdata" // Africa/Lagos on servers without a tz database

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Admin metrics (GET /api/admin/metrics): the numbers behind the staff
// overview. Days are Africa/Lagos days (the `lagos` location, which falls
// back to a fixed UTC+1), never the server's local time.
//
// What counts:
//   - An order is "paid" at its first escrow deposit (the ledger entry made
//     when Paystack confirms the charge), not when it was created. An order
//     in a paid state with no deposit entry (older data) counts at its
//     creation time. Cancelled and never-paid orders are left out.
//   - Sales value is the order total: what the buyer paid, fees included.
//   - Fees earned is the escrow fee on orders completed in the period.
//   - New people are buyer and seller accounts created in the period (staff
//     are left out), split by the role the account has now.
//   - Dispute rate is disputes opened in the period divided by orders paid
//     in it. It is left out when no order was paid.
//   - Identity pass rate is, of the people whose first ID check started in
//     the period and has finished, the share Smile ID approved with no staff
//     review. It is left out when no first check finished.
//
// The previous period is the same stretch one period earlier: for 30 days at
// 09:30 on the 10th, the 30 days ending at 09:30 on 10 November. Part of a
// day is compared with the same part of a day.

// Admin metrics ranges.
const (
	AdminMetricsToday = "today"
	AdminMetrics30d   = "30d"
	AdminMetrics90d   = "90d"
)

// ErrBadMetricsRange is returned for a range that isn't today, 30d or 90d.
var ErrBadMetricsRange = errors.New("range must be today, 30d or 90d")

// adminMetricsTodaySeriesDays is how many days the chart gets for "today",
// so one day's bar has something to stand next to.
const adminMetricsTodaySeriesDays = 14

// adminMetricsTopCategories is how many categories are listed.
const adminMetricsTopCategories = 6

// AdminMetricsDay is one Lagos day of the chart.
type AdminMetricsDay struct {
	// Date is the Lagos calendar day, "2026-12-10".
	Date           string  `json:"date"`
	SalesValue     float64 `json:"salesValue"`
	Orders         int     `json:"orders"`
	NewUsers       int     `json:"newUsers"`
	NewBuyers      int     `json:"newBuyers"`
	NewSellers     int     `json:"newSellers"`
	DisputesOpened int     `json:"disputesOpened"`
}

// AdminMetricsTotals sums a period up.
type AdminMetricsTotals struct {
	SalesValue     float64 `json:"salesValue"`
	Orders         int     `json:"orders"`
	FeesEarned     float64 `json:"feesEarned"`
	NewUsers       int     `json:"newUsers"`
	NewBuyers      int     `json:"newBuyers"`
	NewSellers     int     `json:"newSellers"`
	DisputesOpened int     `json:"disputesOpened"`
	// DisputeRate is a fraction (0.04 is 4%). Nil when no order was paid.
	DisputeRate *float64 `json:"disputeRate,omitempty"`
	// IdentityPassRate is a fraction. Nil when no first check finished.
	IdentityPassRate *float64 `json:"identityPassRate,omitempty"`
	// IdentityChecksFinished is how many first checks the rate is out of.
	IdentityChecksFinished int `json:"identityChecksFinished"`
}

// AdminMetricsStages is where orders stand right now, plus those completed
// in the period.
type AdminMetricsStages struct {
	AwaitingShipment int `json:"awaitingShipment"`
	Shipped          int `json:"shipped"`
	BuyerChecking    int `json:"buyerChecking"`
	InDispute        int `json:"inDispute"`
	CompletedInRange int `json:"completedInRange"`
}

// AdminMetricsQueue is one staff queue: how many items wait and since when.
type AdminMetricsQueue struct {
	Count              int        `json:"count"`
	OldestWaitingSince *time.Time `json:"oldestWaitingSince,omitempty"`
	// PastDeadline (disputes): cases whose current step is overdue.
	PastDeadline *int `json:"pastDeadline,omitempty"`
	// AmountHeld (payouts): the total of the failed and held items.
	AmountHeld *float64 `json:"amountHeld,omitempty"`
	// Unassigned (support): open tickets nobody has taken.
	Unassigned *int `json:"unassigned,omitempty"`
}

// AdminMetricsQueues are the queues that need a person. Each matches its
// queue page: every case not resolved, the identity review list, payouts and
// refunds that failed or are held, open support tickets, open reports.
type AdminMetricsQueues struct {
	Disputes AdminMetricsQueue `json:"disputes"`
	Identity AdminMetricsQueue `json:"identity"`
	Payouts  AdminMetricsQueue `json:"payouts"`
	Support  AdminMetricsQueue `json:"support"`
	Reports  AdminMetricsQueue `json:"reports"`
}

// AdminMetricsCategory is one listing category's sales in the period.
type AdminMetricsCategory struct {
	Category   string  `json:"category"`
	SalesValue float64 `json:"salesValue"`
	Orders     int     `json:"orders"`
}

// AdminMetricsDTO is GET /api/admin/metrics. Amounts are in naira.
type AdminMetricsDTO struct {
	Range    string `json:"range"`
	Timezone string `json:"timezone"`
	Currency string `json:"currency"`
	// From and To bound the period; PreviousFrom and PreviousTo the one
	// it's compared with.
	From          time.Time              `json:"from"`
	To            time.Time              `json:"to"`
	PreviousFrom  time.Time              `json:"previousFrom"`
	PreviousTo    time.Time              `json:"previousTo"`
	Series        []AdminMetricsDay      `json:"series"`
	Totals        AdminMetricsTotals     `json:"totals"`
	Previous      AdminMetricsTotals     `json:"previous"`
	Stages        AdminMetricsStages     `json:"stages"`
	Queues        AdminMetricsQueues     `json:"queues"`
	TopCategories []AdminMetricsCategory `json:"topCategories"`
	GeneratedAt   time.Time              `json:"generatedAt"`
}

// SetMetricsSources gives the admin metrics the services it reads besides
// the ones the summary already uses. Any of them may be nil.
func (s *ModerationService) SetMetricsSources(escrow *EscrowService, payments *PaymentService, support *SupportService) {
	s.escrowService = escrow
	s.paymentService = payments
	s.supportService = support
}

// ParseAdminMetricsRange turns the range query value into a known range.
// Empty means 30 days.
func ParseAdminMetricsRange(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", AdminMetrics30d:
		return AdminMetrics30d, nil
	case AdminMetricsToday:
		return AdminMetricsToday, nil
	case AdminMetrics90d:
		return AdminMetrics90d, nil
	}
	return "", ErrBadMetricsRange
}

// metricsWindow is a period and the one before it, in Lagos time.
type metricsWindow struct {
	from, to         time.Time // from <= t <= to
	prevFrom, prevTo time.Time // prevFrom <= t < prevTo
	seriesFrom       time.Time
	seriesDays       int
}

func newMetricsWindow(rangeKey string, now time.Time) metricsWindow {
	now = now.In(lagos)
	days, seriesDays := 30, 30
	switch rangeKey {
	case AdminMetricsToday:
		days, seriesDays = 1, adminMetricsTodaySeriesDays
	case AdminMetrics90d:
		days, seriesDays = 90, 90
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, lagos)
	from := today.AddDate(0, 0, -(days - 1))
	return metricsWindow{
		from: from, to: now,
		prevFrom: from.AddDate(0, 0, -days), prevTo: now.AddDate(0, 0, -days),
		seriesFrom: today.AddDate(0, 0, -(seriesDays - 1)), seriesDays: seriesDays,
	}
}

func (w metricsWindow) current(t time.Time) bool {
	return !t.Before(w.from) && !t.After(w.to)
}

func (w metricsWindow) previous(t time.Time) bool {
	return !t.Before(w.prevFrom) && t.Before(w.prevTo)
}

// metricsOrder is what the metrics need of an order, copied out of the
// order service so no lock is held while they are worked out.
type metricsOrder struct {
	id, listingID uuid.UUID
	state         db.EscrowState
	total, fee    float64
	created       time.Time
	completed     time.Time
	category      string
	paidAt        time.Time
	paid          bool
}

// wasPaid reports whether an order in this state had money put in escrow.
func wasPaid(state db.EscrowState) bool {
	switch state {
	case db.EscrowStateFundsHeld, db.EscrowStateInTransit, db.EscrowStateInspectionPeriod,
		db.EscrowStateCompleted, db.EscrowStateDisputed, db.EscrowStateRefunded, db.EscrowStateReleasedManual,
		db.EscrowStateCancelPending:
		return true
	}
	return false
}

func ratio(part, whole int) *float64 {
	if whole <= 0 {
		return nil
	}
	v := float64(part) / float64(whole)
	return &v
}

func older(current *time.Time, candidate time.Time) *time.Time {
	if candidate.IsZero() {
		return current
	}
	if current == nil || candidate.Before(*current) {
		c := candidate
		return &c
	}
	return current
}

// GetAdminMetrics works out the overview numbers for a range ("today", "30d"
// or "90d") as of now. Each service's data is copied out under that
// service's own lock, one service at a time.
func (s *ModerationService) GetAdminMetrics(ctx context.Context, rangeKey string, now time.Time) (*AdminMetricsDTO, error) {
	rangeKey, err := ParseAdminMetricsRange(rangeKey)
	if err != nil {
		return nil, err
	}
	w := newMetricsWindow(rangeKey, now)

	out := &AdminMetricsDTO{
		Range: rangeKey, Timezone: "Africa/Lagos", Currency: "NGN",
		From: w.from, To: w.to, PreviousFrom: w.prevFrom, PreviousTo: w.prevTo,
		Series:        make([]AdminMetricsDay, w.seriesDays),
		TopCategories: []AdminMetricsCategory{},
		GeneratedAt:   w.to,
	}
	dayIndex := make(map[string]int, w.seriesDays)
	for i := range out.Series {
		date := w.seriesFrom.AddDate(0, 0, i).Format("2006-01-02")
		out.Series[i].Date = date
		dayIndex[date] = i
	}
	// day finds the chart day a moment falls on, if the chart covers it.
	day := func(t time.Time) *AdminMetricsDay {
		if i, ok := dayIndex[t.In(lagos).Format("2006-01-02")]; ok && !t.After(w.to) {
			return &out.Series[i]
		}
		return nil
	}

	orders := s.metricsOrders()
	categories := map[string]*AdminMetricsCategory{}
	for _, o := range orders {
		switch o.state {
		case db.EscrowStateFundsHeld, db.EscrowStateCancelPending:
			out.Stages.AwaitingShipment++
		case db.EscrowStateInTransit:
			out.Stages.Shipped++
		case db.EscrowStateInspectionPeriod:
			out.Stages.BuyerChecking++
		case db.EscrowStateDisputed:
			out.Stages.InDispute++
		case db.EscrowStateCompleted:
			switch {
			case w.current(o.completed):
				out.Stages.CompletedInRange++
				out.Totals.FeesEarned += o.fee
			case w.previous(o.completed):
				out.Previous.FeesEarned += o.fee
			}
		}
		if !o.paid {
			continue
		}
		if d := day(o.paidAt); d != nil {
			d.Orders++
			d.SalesValue += o.total
		}
		switch {
		case w.current(o.paidAt):
			out.Totals.Orders++
			out.Totals.SalesValue += o.total
			name := o.category
			if name == "" {
				name = "other"
			}
			c := categories[name]
			if c == nil {
				c = &AdminMetricsCategory{Category: name}
				categories[name] = c
			}
			c.Orders++
			c.SalesValue += o.total
		case w.previous(o.paidAt):
			out.Previous.Orders++
			out.Previous.SalesValue += o.total
		}
	}
	for _, c := range categories {
		c.SalesValue = db.RoundToKobo(c.SalesValue)
		out.TopCategories = append(out.TopCategories, *c)
	}
	sort.Slice(out.TopCategories, func(i, j int) bool {
		a, b := out.TopCategories[i], out.TopCategories[j]
		if a.SalesValue != b.SalesValue {
			return a.SalesValue > b.SalesValue
		}
		return a.Category < b.Category
	})
	if len(out.TopCategories) > adminMetricsTopCategories {
		out.TopCategories = out.TopCategories[:adminMetricsTopCategories]
	}

	s.metricsPeople(w, out, day)
	s.metricsDisputes(w, out, day)
	s.metricsIdentity(ctx, w, out)
	s.metricsOtherQueues(ctx, out)

	for i := range out.Series {
		out.Series[i].SalesValue = db.RoundToKobo(out.Series[i].SalesValue)
	}
	for _, t := range []*AdminMetricsTotals{&out.Totals, &out.Previous} {
		t.SalesValue = db.RoundToKobo(t.SalesValue)
		t.FeesEarned = db.RoundToKobo(t.FeesEarned)
		t.DisputeRate = ratio(t.DisputesOpened, t.Orders)
	}
	return out, nil
}

// metricsOrders copies what the metrics need of every order, then adds when
// each was paid (from the escrow ledger) and its category (from the listing,
// when the order kept no snapshot).
func (s *ModerationService) metricsOrders() []metricsOrder {
	if s.orderService == nil {
		return nil
	}
	s.orderService.Mu.RLock()
	orders := make([]metricsOrder, 0, len(s.orderService.OrdersByID))
	for id, o := range s.orderService.OrdersByID {
		if o.DeletedAt != nil {
			continue
		}
		fact := metricsOrder{
			id: id, listingID: o.ListingID, state: o.EscrowState,
			total: o.TotalAmount, fee: o.PlatformFee,
			created: o.CreatedAt, completed: o.UpdatedAt,
		}
		if o.CompletedAt != nil {
			fact.completed = *o.CompletedAt
		}
		if o.ListingSnapshot != nil {
			fact.category = o.ListingSnapshot.Category
		}
		orders = append(orders, fact)
	}
	s.orderService.Mu.RUnlock()

	deposits := map[uuid.UUID]time.Time{}
	if s.escrowService != nil {
		s.escrowService.mu.RLock()
		for id, entries := range s.escrowService.ledger {
			for _, e := range entries {
				if e.TransactionType != db.EscrowTxDeposit {
					continue
				}
				if at, ok := deposits[id]; !ok || e.CreatedAt.Before(at) {
					deposits[id] = e.CreatedAt
				}
			}
		}
		s.escrowService.mu.RUnlock()
	}

	listingCategory := map[uuid.UUID]string{}
	if s.listingService != nil {
		s.listingService.Mu.RLock()
		for _, o := range orders {
			if o.category != "" {
				continue
			}
			if l, ok := s.listingService.ListingsByID[o.listingID]; ok {
				listingCategory[o.listingID] = l.Category
			}
		}
		s.listingService.Mu.RUnlock()
	}

	for i := range orders {
		o := &orders[i]
		if at, ok := deposits[o.id]; ok && o.state != db.EscrowStateCancelled {
			o.paid, o.paidAt = true, at
		} else if wasPaid(o.state) {
			o.paid, o.paidAt = true, o.created
		}
		if o.category == "" {
			o.category = listingCategory[o.listingID]
		}
		o.category = strings.ToLower(strings.TrimSpace(o.category))
	}
	return orders
}

// metricsPeople counts new buyer and seller accounts.
func (s *ModerationService) metricsPeople(w metricsWindow, out *AdminMetricsDTO, day func(time.Time) *AdminMetricsDay) {
	if s.authService == nil {
		return
	}
	type person struct {
		created time.Time
		seller  bool
	}
	s.authService.Mu.RLock()
	people := make([]person, 0, len(s.authService.UsersByID))
	for _, u := range s.authService.UsersByID {
		if u.Role != db.RoleBuyer && u.Role != db.RoleSeller {
			continue
		}
		people = append(people, person{created: u.CreatedAt, seller: u.Role == db.RoleSeller})
	}
	s.authService.Mu.RUnlock()

	add := func(users, buyers, sellers *int, seller bool) {
		*users++
		if seller {
			*sellers++
		} else {
			*buyers++
		}
	}
	for _, p := range people {
		if d := day(p.created); d != nil {
			add(&d.NewUsers, &d.NewBuyers, &d.NewSellers, p.seller)
		}
		switch {
		case w.current(p.created):
			add(&out.Totals.NewUsers, &out.Totals.NewBuyers, &out.Totals.NewSellers, p.seller)
		case w.previous(p.created):
			add(&out.Previous.NewUsers, &out.Previous.NewBuyers, &out.Previous.NewSellers, p.seller)
		}
	}
}

// metricsDisputes counts disputes opened, and fills the disputes queue:
// every case not resolved, the oldest of them, and how many are past the
// deadline of their current step.
func (s *ModerationService) metricsDisputes(w metricsWindow, out *AdminMetricsDTO, day func(time.Time) *AdminMetricsDay) {
	pastDeadline := 0
	out.Queues.Disputes.PastDeadline = &pastDeadline
	if s.disputeService == nil {
		return
	}
	s.disputeService.Mu.RLock()
	opened := make([]time.Time, 0, len(s.disputeService.DisputesByID))
	var open []*db.Dispute
	for _, d := range s.disputeService.DisputesByID {
		if d.DeletedAt != nil {
			continue
		}
		opened = append(opened, d.CreatedAt)
		if d.Status != db.DisputeStatusResolved {
			open = append(open, copyDisputeLocked(d))
		}
	}
	s.disputeService.Mu.RUnlock()

	for _, at := range opened {
		if d := day(at); d != nil {
			d.DisputesOpened++
		}
		switch {
		case w.current(at):
			out.Totals.DisputesOpened++
		case w.previous(at):
			out.Previous.DisputesOpened++
		}
	}

	q := &out.Queues.Disputes
	q.Count = len(open)
	for _, d := range open {
		q.OldestWaitingSince = older(q.OldestWaitingSince, d.CreatedAt)
		// The same deadline the queue page shows for the case's current step.
		if _, _, due := s.disputeService.stageOf(d); due != nil && due.Before(w.to) {
			pastDeadline++
		}
	}
}

// metricsIdentity fills the identity queue (the review list the identity
// page shows) and the pass rate of first checks.
func (s *ModerationService) metricsIdentity(ctx context.Context, w metricsWindow, out *AdminMetricsDTO) {
	if s.kycService == nil {
		return
	}
	reviews := s.kycService.ListPendingReviews(ctx)
	q := &out.Queues.Identity
	q.Count = len(reviews)
	for _, r := range reviews {
		q.OldestWaitingSince = older(q.OldestWaitingSince, r.SubmittedAt)
	}

	type firstCheck struct {
		started time.Time
		passed  bool
	}
	s.kycService.Mu.RLock()
	firsts := make([]firstCheck, 0, len(s.kycService.Verifications))
	for _, list := range s.kycService.Verifications {
		for _, v := range list {
			if strings.HasPrefix(v.ProviderRef, "reverify_") {
				continue // a staff request to verify again, not a check
			}
			if v.Status == db.KYCPending && !captureSubmitted(v) {
				continue // a session the person never finished
			}
			// This is the person's first real check. It counts once it has
			// an answer; it passed if Smile ID approved it with no staff review.
			if v.Status == db.KYCApproved || v.Status == db.KYCRejected {
				firsts = append(firsts, firstCheck{
					started: v.CreatedAt,
					passed:  v.Status == db.KYCApproved && v.ReviewedBy == nil,
				})
			}
			break
		}
	}
	s.kycService.Mu.RUnlock()

	var passed, finished, prevPassed, prevFinished int
	for _, c := range firsts {
		switch {
		case w.current(c.started):
			finished++
			if c.passed {
				passed++
			}
		case w.previous(c.started):
			prevFinished++
			if c.passed {
				prevPassed++
			}
		}
	}
	out.Totals.IdentityChecksFinished, out.Totals.IdentityPassRate = finished, ratio(passed, finished)
	out.Previous.IdentityChecksFinished, out.Previous.IdentityPassRate = prevFinished, ratio(prevPassed, prevFinished)
}

// metricsOtherQueues fills the payouts, support and reports queues.
func (s *ModerationService) metricsOtherQueues(ctx context.Context, out *AdminMetricsDTO) {
	held := 0.0
	out.Queues.Payouts.AmountHeld = &held
	if s.paymentService != nil {
		q := &out.Queues.Payouts
		money := s.paymentService.MoneyQueue()
		add := func(status string, amount float64, created time.Time) {
			if moneyGroup(status) != moneyAttention {
				return
			}
			q.Count++
			held += amount
			q.OldestWaitingSince = older(q.OldestWaitingSince, created)
		}
		for _, p := range money.Payouts {
			add(string(p.Status), p.Amount, p.CreatedAt)
		}
		for _, r := range money.Refunds {
			add(string(r.Status), r.Amount, r.CreatedAt)
		}
		held = db.RoundToKobo(held)
	}

	unassigned := 0
	out.Queues.Support.Unassigned = &unassigned
	if s.supportService != nil {
		q := &out.Queues.Support
		for _, t := range s.supportService.ListTickets(ctx, SupportStatusOpen) {
			q.Count++
			if t.AssignedTo == "" {
				unassigned++
			}
			waiting := t.CreatedAt
			if t.WaitingSince != nil {
				waiting = *t.WaitingSince
			}
			q.OldestWaitingSince = older(q.OldestWaitingSince, waiting)
		}
	}

	s.mu.RLock()
	for _, r := range s.reportsByID {
		if r.Status != db.ReportStatusOpen {
			continue
		}
		out.Queues.Reports.Count++
		out.Queues.Reports.OldestWaitingSince = older(out.Queues.Reports.OldestWaitingSince, r.CreatedAt)
	}
	s.mu.RUnlock()
}
