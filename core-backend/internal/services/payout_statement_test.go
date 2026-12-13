package services

import (
	"bytes"
	"encoding/csv"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestStatementPeriodValidation(t *testing.T) {
	// 00:30 on 10 Dec in Lagos is still 9 Dec in UTC: "today" must be Lagos's.
	now := time.Date(2026, 12, 9, 23, 30, 0, 0, time.UTC)
	ok := []struct{ from, to string }{
		{"2026-12-01", "2026-12-10"},
		{"2026-12-10", "2026-12-10"},
		{"2025-12-10", "2026-12-10"}, // 366 days
	}
	for _, c := range ok {
		p, err := ParseStatementPeriod(c.from, c.to, now)
		if err != nil {
			t.Errorf("%s..%s: %v", c.from, c.to, err)
			continue
		}
		if p.From.Location() != lagos || p.From.Hour() != 0 {
			t.Errorf("period not at Lagos midnight: %v", p.From)
		}
	}
	bad := map[[2]string]string{
		{"", "2026-12-01"}:           "Choose a start date",
		{"01/12/2026", "2026-12-02"}: "like 2026-12-01",
		{"2026-12-05", "2026-12-01"}: "on or before",
		{"2026-12-01", "2026-12-11"}: "can't be after today",
		{"2025-12-09", "2026-12-10"}: "up to 12 months",
	}
	for c, want := range bad {
		_, err := ParseStatementPeriod(c[0], c[1], now)
		var perr *StatementPeriodError
		if !errors.As(err, &perr) || !strings.Contains(err.Error(), want) {
			t.Errorf("%v: err = %v, want %q", c, err, want)
		}
	}
}

func TestStatementAccountKeepsOnlyTheLastFourDigits(t *testing.T) {
	cases := map[string]string{
		"Guaranty Trust Bank (GTBank) •••• 4821": "GTBank ••4821",
		"Access Bank Plc •••• 1180":              "Access Bank ••1180",
		"Some Bank 0123456789":                   "Some Bank ••6789",
		"Kuda Microfinance Bank":                 "Kuda",
		"":                                       "",
	}
	for in, want := range cases {
		if got := StatementAccount(in); got != want {
			t.Errorf("StatementAccount(%q) = %q, want %q", in, got, want)
		}
	}
	if strings.Contains(StatementAccount("Some Bank 0123456789"), "012345") {
		t.Fatal("full account number leaked")
	}
}

func statementFixture(t *testing.T) (*moneyFixture, StatementPeriod) {
	f := newMoneyFixture(t, "sk_test_fake")
	listing := f.addListing(db.ListingSold)
	orderID := uuid.MustParse("b58f953a-1111-4222-8333-444455556666")
	f.orders.Mu.Lock()
	f.orders.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: f.buyer.ID, ListingID: listing,
		ListingSnapshot: &db.ListingSnapshot{Brand: "=HYPERLINK(\"http://evil.example\")", Model: "iPhone 13", Storage: "128GB"}}
	f.orders.Mu.Unlock()
	oldOrder := f.addOrder(db.EscrowStateCompleted) // no snapshot: named from the listing
	f.orders.Mu.Lock()
	f.orders.OrdersByID[oldOrder].ListingID = listing
	f.orders.Mu.Unlock()

	paid := time.Date(2026, 12, 2, 10, 0, 0, 0, testWAT)
	addTestPayout(f, db.Payout{OrderID: &orderID, Amount: 243500, Gross: 250000, Status: db.PayoutStatusCompleted,
		Reference: "SP-PO-1", Account: "Guaranty Trust Bank (GTBank) •••• 4821", CreatedAt: paid.Add(-time.Hour), PaidAt: &paid,
		Deductions: []db.PayoutDeduction{{ReturnCostID: uuid.New(), Amount: 6500}}})
	addTestPayout(f, db.Payout{OrderID: &oldOrder, Amount: 120000, Status: db.PayoutStatusHeld,
		Reference: "SP-PO-2", CreatedAt: time.Date(2026, 12, 5, 9, 0, 0, 0, testWAT)})
	addTestPayout(f, db.Payout{Kind: db.PayoutKindReturnCost, Amount: 6500, Status: db.PayoutStatusProcessing,
		Reference: "SP-RC-1", Account: "Access Bank Plc •••• 1180", CreatedAt: time.Date(2026, 12, 6, 9, 0, 0, 0, testWAT)})
	// Outside the period: created in November, paid on 1 Dec at 00:30 Lagos
	// (still 30 Nov in UTC), so it's in by its paid date.
	early := time.Date(2026, 11, 30, 23, 30, 0, 0, time.UTC)
	addTestPayout(f, db.Payout{Amount: 1000, Status: db.PayoutStatusCompleted, Reference: "SP-PO-3", CreatedAt: early.Add(-72 * time.Hour), PaidAt: &early})
	addTestPayout(f, db.Payout{Amount: 9999, Status: db.PayoutStatusCompleted, Reference: "SP-OLD", CreatedAt: time.Date(2026, 11, 2, 9, 0, 0, 0, testWAT)})

	period, err := ParseStatementPeriod("2026-12-01", "2026-12-09", time.Date(2026, 12, 10, 8, 0, 0, 0, testWAT))
	if err != nil {
		t.Fatal(err)
	}
	return f, period
}

func TestStatementRowsAndTotals(t *testing.T) {
	f, period := statementFixture(t)
	st, err := f.payments.BuildStatement(f.ctx, f.seller.ID, period, time.Date(2026, 12, 10, 8, 0, 0, 0, testWAT))
	if err != nil {
		t.Fatal(err)
	}
	if st.Name != "Ada Obi" || st.Email != "seller@example.com" {
		t.Fatalf("seller = %q %q", st.Name, st.Email)
	}
	if len(st.Rows) != 4 {
		t.Fatalf("rows = %+v", st.Rows)
	}
	first := st.Rows[0]
	if first.Reference != "SP-PO-3" {
		t.Fatalf("rows not oldest first by date: %+v", st.Rows)
	}
	sale := st.Rows[1]
	if sale.Order != "#B58F953A" || !strings.HasSuffix(sale.Item, "iPhone 13 128GB") || sale.Sale != 250000 ||
		sale.Deductions != 6500 || sale.Amount != 243500 || sale.Status != "Paid" || sale.Account != "GTBank ••4821" {
		t.Fatalf("sale row = %+v", sale)
	}
	if held := st.Rows[2]; held.Item != "Apple iPhone 13" || held.Status != "Waiting on you" || held.Sale != 120000 {
		t.Fatalf("held row = %+v", held)
	}
	if rc := st.Rows[3]; !rc.ReturnCost || rc.Item != "Return delivery cost paid back to you" || rc.Status != "Sending" {
		t.Fatalf("return cost row = %+v", rc)
	}
	if st.PaidOut != 244500 || st.OnTheWay != 126500 || st.Deductions != 6500 {
		t.Fatalf("totals = %v %v %v", st.PaidOut, st.OnTheWay, st.Deductions)
	}
}

func TestStatementCSVHasBOMAndBlocksFormulas(t *testing.T) {
	f, period := statementFixture(t)
	st, _ := f.payments.BuildStatement(f.ctx, f.seller.ID, period, time.Now())
	data, err := st.CSV()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(data, []byte("\xEF\xBB\xBF")) {
		t.Fatal("CSV has no byte order mark")
	}
	records, err := csv.NewReader(bytes.NewReader(data[3:])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(records[0], "|") != strings.Join(statementCSVHeader, "|") || len(records) != 5 {
		t.Fatalf("records = %v", records)
	}
	sale := records[2]
	if sale[0] != "2026-12-02" || sale[3] != "250000" || sale[4] != "6500" || sale[5] != "243500" {
		t.Fatalf("sale row = %v", sale)
	}
	if !strings.HasPrefix(sale[2], "'=") {
		t.Fatalf("formula not neutralised: %q", sale[2])
	}
	if strings.Contains(string(data), "₦") || strings.Contains(string(data), "4821 ") {
		t.Fatal("amounts should be plain numbers")
	}
	for in, want := range map[string]string{"=1+1": "'=1+1", "+x": "'+x", "-x": "'-x", "@x": "'@x", "ok": "ok", "": ""} {
		if got := csvSafe(in); got != want {
			t.Errorf("csvSafe(%q) = %q", in, got)
		}
	}
}

func TestStatementPDF(t *testing.T) {
	f, period := statementFixture(t)
	// Enough rows for a second page.
	for i := 0; i < 40; i++ {
		addTestPayout(f, db.Payout{Amount: 1000, Status: db.PayoutStatusCompleted, Reference: "SP-MANY",
			CreatedAt: time.Date(2026, 12, 7, 9, i, 0, 0, testWAT)})
	}
	st, _ := f.payments.BuildStatement(f.ctx, f.seller.ID, period, time.Now())
	data, err := st.PDF()
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(data, []byte("%PDF")) {
		t.Fatal("not a PDF")
	}
	if pages := bytes.Count(data, []byte("/Type /Page\n")); pages < 2 {
		t.Fatalf("pages = %d, want 2 or more", pages)
	}
	if bytes.Contains(data, []byte("0123456789")) {
		t.Fatal("PDF holds a full account number")
	}
}

func TestStatementNairaFormats(t *testing.T) {
	if got := StatementNaira(1248500); got != "NGN 1,248,500" {
		t.Fatal(got)
	}
	if got := Naira(1250.5); got != "₦1,250.50" {
		t.Fatal(got)
	}
	if got := StatementAmount(1250.5); got != "1250.5" {
		t.Fatal(got)
	}
}
