package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

func newStatementHandler(t *testing.T) (*PaymentHandler, *recordingMailer, uuid.UUID) {
	t.Helper()
	t.Setenv("FRONTEND_BASE_URL", "https://app.scrowpoint.test")
	auth := services.NewAuthService()
	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	payments := services.NewPaymentService("", escrow, orders, auth)
	seller, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "seller@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	if err != nil {
		t.Fatal(err)
	}
	mailer := &recordingMailer{}
	h := NewPaymentHandler(payments).WithMailer(mailer)
	h.now = func() time.Time { return time.Date(2026, 12, 10, 9, 0, 0, 0, time.FixedZone("WAT", 3600)) }
	return h, mailer, seller.ID
}

func emailStatement(h *PaymentHandler, seller uuid.UUID, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.EmailStatement(rec, httptest.NewRequest(http.MethodPost, "/api/payouts/statement/email", strings.NewReader(body)), seller)
	return rec
}

func TestEmailStatementAttachesBothFiles(t *testing.T) {
	h, mailer, seller := newStatementHandler(t)
	rec := emailStatement(h, seller, `{"from":"2026-12-01","to":"2026-12-10","email":"Seller@Example.com"}`)
	assertHandlerStatus(t, rec, http.StatusOK)
	var resp struct {
		Data struct{ Message, SentTo string } `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Data.SentTo != "Seller@Example.com" || resp.Data.Message != "Sent to Seller@Example.com." {
		t.Fatalf("response = %s", rec.Body.String())
	}
	// Same address in another case: no notice.
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d emails, want 1", len(mailer.sent))
	}
	msg := mailer.sent[0]
	if msg.Category != services.EmailPayments || msg.Template != "payout_statement" || msg.Subject != "Your payout statement" {
		t.Fatalf("email = %+v", msg)
	}
	if !strings.Contains(msg.Body, "The statement is attached as a PDF and a spreadsheet (CSV).") ||
		!strings.Contains(msg.Body, "1 Dec 2026 to 10 Dec 2026") {
		t.Fatalf("body = %s", msg.Body)
	}
	if len(msg.Attachments) != 2 {
		t.Fatalf("attachments = %d", len(msg.Attachments))
	}
	pdf, csv := msg.Attachments[0], msg.Attachments[1]
	if pdf.Filename != "scrowpoint-statement-2026-12-01_to_2026-12-10.pdf" || pdf.ContentType != "application/pdf" || !bytes.HasPrefix(pdf.Data, []byte("%PDF")) {
		t.Fatalf("pdf = %s %s", pdf.Filename, pdf.ContentType)
	}
	if csv.Filename != "scrowpoint-statement-2026-12-01_to_2026-12-10.csv" || csv.ContentType != "text/csv" || !bytes.HasPrefix(csv.Data, []byte("\xEF\xBB\xBF")) {
		t.Fatalf("csv = %s %s", csv.Filename, csv.ContentType)
	}
}

func TestEmailStatementElsewhereNotifiesTheAccount(t *testing.T) {
	h, mailer, seller := newStatementHandler(t)
	assertHandlerStatus(t, emailStatement(h, seller, `{"from":"2026-12-01","to":"2026-12-10","email":"books@accountant.example"}`), http.StatusOK)
	if len(mailer.sent) != 2 {
		t.Fatalf("sent %d emails, want statement + notice", len(mailer.sent))
	}
	statement, notice := mailer.sent[0], mailer.sent[1]
	if statement.To != "books@accountant.example" || len(statement.Attachments) != 2 {
		t.Fatalf("statement = %+v", statement.To)
	}
	if notice.To != "seller@example.com" || len(notice.Attachments) != 0 || notice.Category != services.EmailSecurity ||
		!strings.Contains(notice.Body, "A payout statement for 1 Dec 2026 to 10 Dec 2026 was sent to books@accountant.example. If this wasn't you, change your password.") {
		t.Fatalf("notice = %+v", notice)
	}
}

func TestEmailStatementValidatesAndLimits(t *testing.T) {
	h, mailer, seller := newStatementHandler(t)
	for body, want := range map[string]string{
		`{"from":"2026-12-01","to":"2026-12-10","email":"not-an-email"}`:              "Enter an email address",
		`{"from":"2026-12-01","to":"2026-12-10","email":"Ada <a@example.com>"}`:       "Enter an email address",
		`{"from":"2026-12-10","to":"2026-12-01","email":"a@example.com"}`:             "on or before",
		`{"from":"2026-12-01","to":"2026-12-11","email":"a@example.com"}`:             "after today",
		`{"from":"2025-01-01","to":"2026-12-10","email":"a@example.com"}`:             "12 months",
		`{"from":"2026-12-01","to":"2026-12-10","email":"a@example.com\r\nBcc: x@y"}`: "Enter an email address",
	} {
		rec := emailStatement(h, seller, body)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), want) {
			t.Errorf("%s: %d %s", body, rec.Code, rec.Body.String())
		}
	}
	if len(mailer.sent) != 0 {
		t.Fatal("invalid requests sent email")
	}

	ok := `{"from":"2026-12-01","to":"2026-12-10","email":"seller@example.com"}`
	for i := 0; i < 5; i++ {
		assertHandlerStatus(t, emailStatement(h, seller, ok), http.StatusOK)
	}
	rec := emailStatement(h, seller, ok)
	assertHandlerStatus(t, rec, http.StatusTooManyRequests)
	if !strings.Contains(rec.Body.String(), "up to 5 statements a day") {
		t.Fatalf("429 body = %s", rec.Body.String())
	}
	if len(mailer.sent) != 5 {
		t.Fatalf("sent %d emails, want 5", len(mailer.sent))
	}
	// Another seller has their own allowance.
	_, _, other := newStatementHandler(t)
	assertHandlerStatus(t, emailStatement(h, other, ok), http.StatusOK)
}

func TestDownloadStatementServesFiles(t *testing.T) {
	h, _, seller := newStatementHandler(t)
	for format, contentType := range map[string]string{"csv": "text/csv; charset=utf-8", "pdf": "application/pdf"} {
		rec := httptest.NewRecorder()
		h.DownloadStatement(rec, httptest.NewRequest(http.MethodGet, "/api/payouts/statement?from=2026-12-01&to=2026-12-10&format="+format, nil), seller)
		assertHandlerStatus(t, rec, http.StatusOK)
		if rec.Header().Get("Content-Type") != contentType ||
			rec.Header().Get("Content-Disposition") != `attachment; filename="scrowpoint-statement-2026-12-01_to_2026-12-10.`+format+`"` {
			t.Fatalf("%s headers = %v", format, rec.Header())
		}
	}
	rec := httptest.NewRecorder()
	h.DownloadStatement(rec, httptest.NewRequest(http.MethodGet, "/api/payouts/statement?from=2026-12-01&to=2026-12-10&format=xls", nil), seller)
	assertHandlerStatus(t, rec, http.StatusBadRequest)
}

func TestGetPayoutsKeepsThePlainListWithoutParameters(t *testing.T) {
	h, _, seller := newStatementHandler(t)
	rec := httptest.NewRecorder()
	h.GetPayouts(rec, httptest.NewRequest(http.MethodGet, "/api/payouts", nil), seller)
	assertHandlerStatus(t, rec, http.StatusOK)
	if !strings.Contains(rec.Body.String(), `"data":[]`) {
		t.Fatalf("plain list = %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.GetPayouts(rec, httptest.NewRequest(http.MethodGet, "/api/payouts?limit=20", nil), seller)
	assertHandlerStatus(t, rec, http.StatusOK)
	if !strings.Contains(rec.Body.String(), `"payouts":[]`) || !strings.Contains(rec.Body.String(), `"needsAction":[]`) {
		t.Fatalf("page = %s", rec.Body.String())
	}
	for _, bad := range []string{"limit=0", "limit=x", "limit=51", "status=lost", "cursor=zz"} {
		rec = httptest.NewRecorder()
		h.GetPayouts(rec, httptest.NewRequest(http.MethodGet, "/api/payouts?"+bad, nil), seller)
		assertHandlerStatus(t, rec, http.StatusBadRequest)
	}
}
