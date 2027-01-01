package services

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-pdf/fpdf"
	"github.com/google/uuid"

	"core-backend/internal/db"
)

// StatementMaxDays is the longest period one statement covers.
const StatementMaxDays = 366

// StatementPeriodError says what is wrong with a statement's dates, in words
// the seller can act on.
type StatementPeriodError struct{ msg string }

func (e *StatementPeriodError) Error() string { return e.msg }

// StatementPeriod is a range of whole days in Lagos time, From and To
// inclusive. Both are midnight at the start of the day.
type StatementPeriod struct {
	From time.Time
	To   time.Time
}

// Label is "1 Dec 2026 to 31 Dec 2026".
func (p StatementPeriod) Label() string {
	return StatementDate(p.From) + " to " + StatementDate(p.To)
}

// FileStem is "scrowpoint-statement-2026-12-01_to_2026-12-31".
func (p StatementPeriod) FileStem() string {
	return "scrowpoint-statement-" + p.From.Format("2006-01-02") + "_to_" + p.To.Format("2006-01-02")
}

func (p StatementPeriod) contains(t time.Time) bool {
	day := t.In(lagos)
	return !day.Before(p.From) && day.Before(p.To.AddDate(0, 0, 1))
}

// StatementDate formats a day the way the website does: "1 Dec 2026".
func StatementDate(t time.Time) string { return t.In(lagos).Format("2 Jan 2006") }

// ParseStatementPeriod checks a statement's dates (YYYY-MM-DD): from on or
// before to, to no later than today in Lagos, and at most StatementMaxDays
// days in all.
func ParseStatementPeriod(from, to string, now time.Time) (StatementPeriod, error) {
	from, to = strings.TrimSpace(from), strings.TrimSpace(to)
	if from == "" || to == "" {
		return StatementPeriod{}, &StatementPeriodError{"Choose a start date and an end date."}
	}
	start, err1 := time.ParseInLocation("2006-01-02", from, lagos)
	end, err2 := time.ParseInLocation("2006-01-02", to, lagos)
	if err1 != nil || err2 != nil {
		return StatementPeriod{}, &StatementPeriodError{"Use dates written like 2026-12-01."}
	}
	if start.After(end) {
		return StatementPeriod{}, &StatementPeriodError{"The start date must be on or before the end date."}
	}
	n := now.In(lagos)
	today := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, lagos)
	if end.After(today) {
		return StatementPeriod{}, &StatementPeriodError{"The end date can't be after today."}
	}
	// Calendar days, counted on dates so a time zone change can't shift them.
	days := int(math.Round(end.Sub(start).Hours()/24)) + 1
	if days > StatementMaxDays {
		return StatementPeriod{}, &StatementPeriodError{"A statement can cover up to 12 months. Choose a shorter period."}
	}
	return StatementPeriod{From: start, To: end}, nil
}

// StatementRow is one payout on a statement.
type StatementRow struct {
	Date       time.Time // when it was paid, or created if not paid yet
	Order      string    // "#B58F953A", or "" when there is no order
	Item       string    // the listing's brand, model and storage; "" if unknown
	Sale       float64   // the sale amount before return costs were kept
	Deductions float64   // return delivery and courier costs kept from it
	Amount     float64   // what goes to the bank
	Status     string    // Paid, Sending, Waiting on you, Didn't go through
	Account    string    // "GTBank ••1234"
	Reference  string
	ReturnCost bool // a return delivery cost paid back to this user
}

// Statement is a seller's payouts for a period. Sellers pay no escrow fee
// (the buyer does), so there is no fee column.
type Statement struct {
	Name      string
	Email     string // the account's email
	Period    StatementPeriod
	Generated time.Time
	Rows      []StatementRow
	// PaidOut was paid to the bank; OnTheWay is not paid yet (sending,
	// waiting on the seller, or being tried again); Deductions are return
	// delivery costs kept from sale payouts.
	PaidOut    float64
	OnTheWay   float64
	Deductions float64
}

// StatementStatus says what a payout status means, in the words the wallet uses.
func StatementStatus(status db.PayoutStatus) string {
	switch status {
	case db.PayoutStatusCompleted:
		return "Paid"
	case db.PayoutStatusHeld:
		return "Waiting on you"
	case db.PayoutStatusFailed:
		return "Didn't go through"
	default:
		return "Sending"
	}
}

// shortBankNames are the names the wallet shows, by the full names stored on
// payout accounts (nigerianBankDirectory).
var shortBankNames = map[string]string{
	"Guaranty Trust Bank (GTBank)":    "GTBank",
	"Zenith Bank Plc":                 "Zenith",
	"Access Bank Plc":                 "Access Bank",
	"United Bank for Africa (UBA)":    "UBA",
	"First Bank of Nigeria":           "First Bank",
	"First City Monument Bank (FCMB)": "FCMB",
	"Ecobank Nigeria":                 "Ecobank",
	"Fidelity Bank Plc":               "Fidelity",
	"Sterling Bank Plc":               "Sterling",
	"Wema Bank Plc":                   "Wema",
	"Kuda Microfinance Bank":          "Kuda",
	"OPay Digital Services":           "Opay",
	"Moniepoint MFB":                  "Moniepoint",
}

// StatementAccount turns a payout's account ("Guaranty Trust Bank (GTBank)
// •••• 4821") into "GTBank ••4821". Only the last four digits are ever kept,
// whatever the stored text holds.
func StatementAccount(account string) string {
	account = strings.TrimSpace(account)
	if account == "" {
		return ""
	}
	// The bank name is the text before the first digit or bullet.
	cut := strings.IndexFunc(account, func(r rune) bool { return r == '•' || r == '*' || (r >= '0' && r <= '9') })
	bank := account
	if cut >= 0 {
		bank = account[:cut]
	}
	bank = strings.TrimSpace(bank)
	if short, ok := shortBankNames[bank]; ok {
		bank = short
	}
	var digits []rune
	for _, r := range account {
		if r >= '0' && r <= '9' {
			digits = append(digits, r)
		}
	}
	if len(digits) >= 4 {
		last4 := string(digits[len(digits)-4:])
		if bank == "" {
			return "••" + last4
		}
		return bank + " ••" + last4
	}
	return bank
}

func statementItem(order *db.Order, listing *db.Listing) string {
	var parts []string
	switch {
	case order != nil && order.ListingSnapshot != nil:
		parts = []string{order.ListingSnapshot.Brand, order.ListingSnapshot.Model, order.ListingSnapshot.Storage}
	case listing != nil:
		parts = []string{listing.Brand, listing.Model, listing.Storage}
	}
	kept := parts[:0]
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			kept = append(kept, p)
		}
	}
	return strings.Join(kept, " ")
}

// BuildStatement gathers the seller's payouts dated in the period (paid
// date, or created date when not paid yet), oldest first.
func (s *PaymentService) BuildStatement(ctx context.Context, sellerID uuid.UUID, period StatementPeriod, now time.Time) (*Statement, error) {
	st := &Statement{Period: period, Generated: now, Rows: []StatementRow{}}
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, sellerID); err == nil {
			s.authService.Mu.RLock()
			st.Name, st.Email = u.Name, u.Email
			s.authService.Mu.RUnlock()
		}
	}

	// Copy what's needed under the payments lock, then look up orders after
	// it is released, so no two service locks are ever held together.
	type pending struct {
		p       db.Payout
		orderID *uuid.UUID
	}
	var picked []pending
	s.mu.RLock()
	for _, p := range s.payouts[sellerID] {
		date := p.CreatedAt
		if p.PaidAt != nil {
			date = *p.PaidAt
		}
		if !period.contains(date) {
			continue
		}
		cp := *p
		cp.Deductions = append([]db.PayoutDeduction(nil), p.Deductions...)
		orderID := p.OrderID
		if orderID == nil && p.Kind == db.PayoutKindReturnCost && p.ReturnCostID != nil {
			if rc, ok := s.returnCosts[*p.ReturnCostID]; ok {
				id := rc.OrderID
				orderID = &id
			}
		}
		picked = append(picked, pending{p: cp, orderID: orderID})
	}
	s.mu.RUnlock()

	for _, item := range picked {
		p := item.p
		row := StatementRow{
			Date:      p.CreatedAt,
			Amount:    p.Amount,
			Status:    StatementStatus(p.Status),
			Account:   StatementAccount(p.Account),
			Reference: p.Reference,
		}
		if p.PaidAt != nil {
			row.Date = *p.PaidAt
		}
		for _, d := range p.Deductions {
			row.Deductions = db.RoundToKobo(row.Deductions + d.Amount)
		}
		row.Sale = p.Gross
		if row.Sale == 0 {
			row.Sale = db.RoundToKobo(p.Amount + row.Deductions)
		}
		if item.orderID != nil {
			row.Order = OrderNumber(*item.orderID)
		}
		if p.Kind == db.PayoutKindReturnCost {
			row.ReturnCost = true
			row.Item = "Return delivery cost paid back to you"
		} else if item.orderID != nil {
			row.Item = s.orderItemName(ctx, *item.orderID)
		}
		st.Rows = append(st.Rows, row)
		if p.Status == db.PayoutStatusCompleted {
			st.PaidOut = db.RoundToKobo(st.PaidOut + p.Amount)
		} else {
			st.OnTheWay = db.RoundToKobo(st.OnTheWay + p.Amount)
		}
		st.Deductions = db.RoundToKobo(st.Deductions + row.Deductions)
	}
	sort.SliceStable(st.Rows, func(i, j int) bool { return st.Rows[i].Date.Before(st.Rows[j].Date) })
	return st, nil
}

// orderItemName names an order's item from what the seller promised (the
// listing snapshot), or the listing itself for older orders.
func (s *PaymentService) orderItemName(ctx context.Context, orderID uuid.UUID) string {
	if s.orderService == nil {
		return ""
	}
	s.orderService.Mu.RLock()
	order, ok := s.orderService.OrdersByID[orderID]
	var snapshot *db.Order
	var listingID uuid.UUID
	if ok {
		cp := *order
		snapshot = &cp
		listingID = order.ListingID
	}
	s.orderService.Mu.RUnlock()
	if snapshot == nil {
		return ""
	}
	if snapshot.ListingSnapshot != nil {
		return statementItem(snapshot, nil)
	}
	listing, err := s.orderService.listingService.listingForOrder(ctx, listingID)
	if err != nil {
		return ""
	}
	return statementItem(nil, listing)
}

// ValidStatementEmail reports whether addr is a bare email address we can
// send a statement to.
func ValidStatementEmail(addr string) bool {
	clean, err := cleanRecipient(addr)
	if err != nil {
		return false
	}
	_, domain, _ := strings.Cut(clean, "@")
	return strings.Contains(strings.Trim(domain, "."), ".")
}

// StatementAmount writes an amount as a plain number for a spreadsheet:
// "248500", or "1250.5" with kobo.
func StatementAmount(v float64) string {
	return strconv.FormatFloat(db.RoundToKobo(v), 'f', -1, 64)
}

// csvSafe stops a spreadsheet from running text as a formula: item names are
// typed by sellers, so a cell starting with = + - @ (or a tab or carriage
// return) gets a leading apostrophe.
func csvSafe(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t\r", rune(s[0])) {
		return "'" + s
	}
	return s
}

// statementCSVHeader is the spreadsheet's first row.
var statementCSVHeader = []string{
	"Date", "Order number", "Item", "Sale amount (NGN)", "Return cost kept (NGN)",
	"Amount (NGN)", "Status", "Bank account", "Reference",
}

// CSV writes the statement as a spreadsheet: UTF-8 with a byte order mark (so
// Excel reads it as UTF-8), a header row, one row per payout and plain
// numbers for amounts. Dates are YYYY-MM-DD so they sort.
func (st *Statement) CSV() ([]byte, error) {
	var buf bytes.Buffer
	buf.WriteString("\xEF\xBB\xBF")
	w := csv.NewWriter(&buf)
	w.UseCRLF = true
	if err := w.Write(statementCSVHeader); err != nil {
		return nil, err
	}
	for _, r := range st.Rows {
		record := []string{
			r.Date.In(lagos).Format("2006-01-02"),
			csvSafe(r.Order),
			csvSafe(r.Item),
			StatementAmount(r.Sale),
			StatementAmount(r.Deductions),
			StatementAmount(r.Amount),
			csvSafe(r.Status),
			csvSafe(r.Account),
			csvSafe(r.Reference),
		}
		if err := w.Write(record); err != nil {
			return nil, err
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// Naira writes an amount for an email: "₦248,500", or "₦1,250.50" with kobo.
func Naira(v float64) string {
	return "₦" + groupThousands(v)
}

// StatementNaira writes an amount for the PDF and emails: "NGN 248,500" (the
// PDF's built-in fonts have no naira sign).
func StatementNaira(v float64) string {
	return "NGN " + groupThousands(v)
}

func groupThousands(v float64) string {
	kobo := int64(math.Round(math.Abs(v) * 100))
	whole, frac := kobo/100, kobo%100
	digits := strconv.FormatInt(whole, 10)
	var b strings.Builder
	if v < 0 {
		b.WriteByte('-')
	}
	for i, d := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(d)
	}
	if frac != 0 {
		fmt.Fprintf(&b, ".%02d", frac)
	}
	return b.String()
}

type pdfColumn struct {
	title string
	width float64
	right bool
}

// PDF writes the statement as an A4 (landscape) PDF: the totals, then a table
// whose header repeats on every page, with "Page 1 of N" at the foot.
func (st *Statement) PDF() ([]byte, error) {
	const margin = 12.0
	pdf := fpdf.New("L", "mm", "A4", "")
	pdf.SetMargins(margin, margin, margin)
	pdf.SetAutoPageBreak(false, margin)
	pdf.SetTitle("Scrowpoint payout statement", true)
	pdf.SetAuthor("Scrowpoint", true)
	pdf.SetCreationDate(st.Generated)
	pdf.AliasNbPages("{nb}")
	tr := pdf.UnicodeTranslatorFromDescriptor("") // UTF-8 to the core fonts' cp1252
	_, pageH := pdf.GetPageSize()

	pdf.SetFooterFunc(func() {
		pdf.SetY(-margin + 2)
		pdf.SetFont("Helvetica", "", 8)
		pdf.SetTextColor(110, 110, 110)
		pdf.CellFormat(0, 5, tr(fmt.Sprintf("Page %d of {nb}", pdf.PageNo())), "", 0, "R", false, 0, "")
		pdf.SetX(margin)
		pdf.CellFormat(0, 5, tr("Scrowpoint payout statement · "+st.Period.Label()), "", 0, "L", false, 0, "")
	})

	columns := []pdfColumn{
		{"Date", 24, false},
		{"Order", 24, false},
		{"Item", 62, false},
		{"Sale amount", 28, true},
		{"Return cost kept", 28, true},
		{"Paid to bank", 28, true},
		{"Status", 27, false},
		{"Bank account", 30, false},
		{"Reference", 22, false},
	}
	// Reference takes what's left of the page width.
	pageW, _ := pdf.GetPageSize()
	used := 0.0
	for _, c := range columns[:len(columns)-1] {
		used += c.width
	}
	columns[len(columns)-1].width = pageW - 2*margin - used

	fit := func(text string, width float64) string {
		text = tr(text)
		if pdf.GetStringWidth(text) <= width-2 {
			return text
		}
		// text is cp1252 now: one byte per character.
		ellipsis := "..."
		for len(text) > 0 && pdf.GetStringWidth(text+ellipsis) > width-2 {
			text = text[:len(text)-1]
		}
		return strings.TrimSpace(text) + ellipsis
	}
	header := func() {
		pdf.SetFont("Helvetica", "B", 9)
		pdf.SetFillColor(240, 240, 236)
		pdf.SetTextColor(20, 20, 20)
		for _, c := range columns {
			align := "L"
			if c.right {
				align = "R"
			}
			pdf.CellFormat(c.width, 8, tr(c.title), "B", 0, align, true, 0, "")
		}
		pdf.Ln(-1)
		pdf.SetFont("Helvetica", "", 9)
	}

	pdf.AddPage()
	pdf.SetTextColor(20, 20, 20)
	pdf.SetFont("Helvetica", "B", 16)
	pdf.CellFormat(0, 8, "Scrowpoint", "", 1, "L", false, 0, "")
	pdf.SetFont("Helvetica", "B", 13)
	pdf.CellFormat(0, 8, "Payout statement", "", 1, "L", false, 0, "")
	pdf.SetFont("Helvetica", "", 10)
	pdf.SetTextColor(60, 60, 60)
	if st.Name != "" {
		pdf.CellFormat(0, 6, tr(st.Name), "", 1, "L", false, 0, "")
	}
	pdf.CellFormat(0, 6, tr("Period: "+st.Period.Label()), "", 1, "L", false, 0, "")
	pdf.CellFormat(0, 6, tr("Made on "+StatementDate(st.Generated)), "", 1, "L", false, 0, "")
	pdf.Ln(3)

	pdf.SetTextColor(20, 20, 20)
	for _, total := range []struct{ label, value string }{
		{"Paid out in this period", StatementNaira(st.PaidOut)},
		{"Still on its way", StatementNaira(st.OnTheWay)},
		{"Return and courier costs kept", StatementNaira(st.Deductions)},
	} {
		pdf.SetFont("Helvetica", "", 10)
		pdf.CellFormat(55, 6, tr(total.label), "", 0, "L", false, 0, "")
		pdf.SetFont("Helvetica", "B", 10)
		pdf.CellFormat(40, 6, tr(total.value), "", 1, "R", false, 0, "")
	}
	pdf.Ln(4)

	header()
	if len(st.Rows) == 0 {
		pdf.SetTextColor(90, 90, 90)
		pdf.CellFormat(0, 10, "No payouts in this period.", "", 1, "L", false, 0, "")
	}
	const rowH = 7.0
	for _, r := range st.Rows {
		if pdf.GetY()+rowH > pageH-margin-6 {
			pdf.AddPage()
			header()
		}
		pdf.SetTextColor(20, 20, 20)
		cells := []string{
			StatementDate(r.Date), r.Order, r.Item,
			StatementNaira(r.Sale), StatementNaira(r.Deductions), StatementNaira(r.Amount),
			r.Status, r.Account, r.Reference,
		}
		for i, c := range columns {
			align := "L"
			if c.right {
				align = "R"
			}
			pdf.CellFormat(c.width, rowH, fit(cells[i], c.width), "B", 0, align, false, 0, "")
		}
		pdf.Ln(-1)
	}

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
