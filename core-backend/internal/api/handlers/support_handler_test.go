package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

type recordingMailer struct{ sent []services.EmailMessage }

func (m *recordingMailer) DeliverEmail(_ *http.Request, msg services.EmailMessage) (bool, error) {
	m.sent = append(m.sent, msg)
	return false, nil
}

func newTestSupportHandler(t *testing.T) (*SupportHandler, *recordingMailer) {
	t.Setenv("SUPPORT_INBOX_EMAIL", "help@scrowpoint.test")
	t.Setenv("FRONTEND_BASE_URL", "https://app.scrowpoint.test")
	mailer := &recordingMailer{}
	h := NewSupportHandler(services.NewSupportService()).WithMailer(mailer)
	h.dispatch = func(send func()) { send() } // run sends inline so tests can inspect them
	return h, mailer
}

func postSupport(t *testing.T, h *SupportHandler, path, body string, viewer *SupportViewer) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	if path == "/api/support/tickets" {
		h.CreateSupportTicket(rec, req, viewer)
	} else {
		h.HandleSupportMessages(rec, req, viewer)
	}
	return rec
}

func TestNewTicketEmailsTheTeamAndSendsAReceipt(t *testing.T) {
	h, mailer := newTestSupportHandler(t)
	rec := postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"guest-session-00000000000001","message":"Click http://evil.example now","userEmail":"Guest@Example.com","userName":"Guest"}`, nil)
	assertHandlerStatus(t, rec, http.StatusCreated)

	if len(mailer.sent) != 2 {
		t.Fatalf("sent %d emails, want team alert + receipt", len(mailer.sent))
	}
	team, receipt := mailer.sent[0], mailer.sent[1]
	if team.To != "help@scrowpoint.test" || team.Category != services.EmailInternal ||
		!strings.Contains(team.Body, "Click http://evil.example now") || !strings.Contains(team.Body, "guest: typed, not verified") ||
		!strings.Contains(team.Body, "https://app.scrowpoint.test/admin/support?ticket=SUP-") {
		t.Fatalf("team alert = %+v", team)
	}
	if receipt.To != "guest@example.com" || receipt.Category != services.EmailSupport || strings.Contains(receipt.Body, "evil") {
		t.Fatalf("receipt must go to the customer and never repeat their text: %+v", receipt)
	}

	// A follow-up right away doesn't email the team again (10-minute window)
	// and never sends another receipt.
	postSupport(t, h, "/api/support/messages", `{"sessionId":"guest-session-00000000000001","text":"Any update?"}`, nil)
	if len(mailer.sent) != 2 {
		t.Fatalf("follow-up sent %d more emails", len(mailer.sent)-2)
	}
}

func TestSupportUsesTheSignedInAccountNotTheBody(t *testing.T) {
	h, mailer := newTestSupportHandler(t)
	viewer := &SupportViewer{UserID: uuid.New(), Email: "ada@example.com", Name: "Ada Obi"}
	rec := postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"signed-in-session-0000000001","message":"Help","userId":"someone-else","userEmail":"eve@example.com","userName":"Eve"}`, viewer)
	assertHandlerStatus(t, rec, http.StatusCreated)
	var body struct {
		Data services.SupportExchangeResponse `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	ticket := body.Data.Ticket
	if ticket.UserEmail != "ada@example.com" || ticket.UserID != viewer.UserID.String() || !ticket.SignedIn {
		t.Fatalf("ticket identity = %+v", ticket)
	}
	if mailer.sent[1].To != "ada@example.com" {
		t.Fatalf("receipt went to %s", mailer.sent[1].To)
	}
}

func TestGuestsCannotClaimAUserIDOrABadEmail(t *testing.T) {
	h, _ := newTestSupportHandler(t)
	rec := postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"guest-session-00000000000002","message":"Hi","userEmail":"Eve <eve@example.com>"}`, nil)
	assertHandlerStatus(t, rec, http.StatusBadRequest)

	rec = postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"guest-session-00000000000003","message":"Hi","userId":"`+uuid.NewString()+`"}`, nil)
	assertHandlerStatus(t, rec, http.StatusCreated)
	if strings.Contains(rec.Body.String(), `"userId"`) {
		t.Fatalf("a guest's claimed user id was stored: %s", rec.Body.String())
	}
}

func TestReceiptsToOneAddressAreLimited(t *testing.T) {
	h, mailer := newTestSupportHandler(t)
	for i := 0; i < 5; i++ {
		session := "receipt-limit-session-000000" + string(rune('a'+i))
		postSupport(t, h, "/api/support/tickets", `{"sessionId":"`+session+`","message":"Hi","userEmail":"victim@example.com"}`, nil)
	}
	receipts := 0
	for _, m := range mailer.sent {
		if m.Template == "support_ticket_received" {
			receipts++
		}
	}
	if receipts != 3 {
		t.Fatalf("receipts to one address = %d, want 3 a day", receipts)
	}
}

func TestStaffReplyIsEmailedToTheCustomer(t *testing.T) {
	h, mailer := newTestSupportHandler(t)
	rec := postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"reply-session-0000000000001","message":"Where is my refund?","userEmail":"buyer@example.com","userName":"Bola Ade"}`, nil)
	var created struct {
		Data services.SupportExchangeResponse `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	number := created.Data.Ticket.TicketNumber

	rec = httptest.NewRecorder()
	h.ReplyToTicket(rec, httptest.NewRequest(http.MethodPost, "/api/admin/support/tickets/"+number+"/reply",
		strings.NewReader(`{"text":"Your refund was sent today.","close":true}`)), number, uuid.New(), "Ada Obi")
	assertHandlerStatus(t, rec, http.StatusCreated)
	if !strings.Contains(rec.Body.String(), `"emailed":true`) || !strings.Contains(rec.Body.String(), `"status":"closed"`) {
		t.Fatalf("reply response = %s", rec.Body.String())
	}
	last := mailer.sent[len(mailer.sent)-1]
	if last.To != "buyer@example.com" || last.Template != "support_reply" || !strings.Contains(last.Body, "Your refund was sent today.") || !strings.Contains(last.Body, "Hi Bola") {
		t.Fatalf("reply email = %+v", last)
	}

	rec = httptest.NewRecorder()
	h.ListTickets(rec, httptest.NewRequest(http.MethodGet, "/api/admin/support/tickets?status=closed", nil))
	if !strings.Contains(rec.Body.String(), number) {
		t.Fatalf("closed inbox = %s", rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ListTickets(rec, httptest.NewRequest(http.MethodGet, "/api/admin/support/tickets?status=bogus", nil))
	assertHandlerStatus(t, rec, http.StatusBadRequest)
	rec = httptest.NewRecorder()
	h.GetTicket(rec, httptest.NewRequest(http.MethodGet, "/api/admin/support/tickets/SUP-1", nil), "SUP-1")
	assertHandlerStatus(t, rec, http.StatusNotFound)
	rec = httptest.NewRecorder()
	h.SetTicketStatus(rec, httptest.NewRequest(http.MethodPost, "/api/admin/support/tickets/"+number+"/status",
		strings.NewReader(`{"status":"open"}`)), number, uuid.New(), "Ada Obi")
	assertHandlerStatus(t, rec, http.StatusOK)
}

// slowMailer blocks every send until release is closed, then reports whether
// the send's context was still usable.
type slowMailer struct {
	release chan struct{}
	results chan error
}

func (m *slowMailer) DeliverEmail(r *http.Request, _ services.EmailMessage) (bool, error) {
	<-m.release
	m.results <- r.Context().Err()
	return false, nil
}

func TestSupportRepliesBeforeTheEmailIsSent(t *testing.T) {
	t.Setenv("SUPPORT_INBOX_EMAIL", "help@scrowpoint.test")
	mailer := &slowMailer{release: make(chan struct{}), results: make(chan error, 4)}
	h := NewSupportHandler(services.NewSupportService()).WithMailer(mailer) // real background dispatch

	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		done <- postSupport(t, h, "/api/support/tickets",
			`{"sessionId":"slow-mail-session-000000000001","message":"Hello","userEmail":"guest@example.com"}`, nil)
	}()
	select {
	case rec := <-done:
		assertHandlerStatus(t, rec, http.StatusCreated)
	case <-time.After(2 * time.Second):
		t.Fatal("the ticket response waited for the email to be sent")
	}

	// The response is written (so the request's context is gone), yet both
	// sends (team alert and receipt) still run with a live context.
	close(mailer.release)
	for i := 0; i < 2; i++ {
		select {
		case err := <-mailer.results:
			if err != nil {
				t.Fatalf("send %d ran with a cancelled context: %v", i+1, err)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("send %d never ran", i+1)
		}
	}
}

func TestSupportChatBelongsToOneAccountAndEnds(t *testing.T) {
	h, _ := newTestSupportHandler(t)
	ada := &SupportViewer{UserID: uuid.New(), Email: "ada@example.com", Name: "Ada Obi"}
	bola := &SupportViewer{UserID: uuid.New(), Email: "bola@example.com", Name: "Bola Ade"}
	session := "shared-device-session-000001"
	assertHandlerStatus(t, postSupport(t, h, "/api/support/tickets", `{"sessionId":"`+session+`","message":"Help"}`, ada), http.StatusCreated)

	// Bola, signed in on the same browser, gets a fresh chat and can't write to Ada's.
	rec := httptest.NewRecorder()
	h.HandleSupportMessages(rec, httptest.NewRequest(http.MethodGet, "/api/support/messages?sessionId="+session, nil), bola)
	assertHandlerStatus(t, rec, http.StatusOK)
	if strings.Contains(rec.Body.String(), "Help") || strings.Contains(rec.Body.String(), `"ticket":{`) {
		t.Fatalf("another account saw the chat: %s", rec.Body.String())
	}
	assertHandlerStatus(t, postSupport(t, h, "/api/support/messages", `{"sessionId":"`+session+`","text":"hi"}`, bola), http.StatusConflict)

	end := func(viewer *SupportViewer) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.EndConversation(rec, httptest.NewRequest(http.MethodPost, "/api/support/conversation/end", strings.NewReader(`{"sessionId":"`+session+`"}`)), viewer)
		return rec
	}
	assertHandlerStatus(t, end(bola), http.StatusConflict)
	assertHandlerStatus(t, end(ada), http.StatusOK)
	assertHandlerStatus(t, postSupport(t, h, "/api/support/messages", `{"sessionId":"`+session+`","text":"again"}`, ada), http.StatusConflict)

	rate := httptest.NewRecorder()
	h.RateConversation(rate, httptest.NewRequest(http.MethodPost, "/api/support/rating",
		strings.NewReader(`{"sessionId":"`+session+`","rating":5,"comment":"Great"}`)), ada)
	assertHandlerStatus(t, rate, http.StatusOK)
	if !strings.Contains(rate.Body.String(), `"rating":5`) {
		t.Fatalf("rating response = %s", rate.Body.String())
	}
}

func TestStaffGetsA403OnTheirOwnTicket(t *testing.T) {
	h, _ := newTestSupportHandler(t)
	ada, bola := uuid.New(), uuid.New()
	rec := postSupport(t, h, "/api/support/tickets",
		`{"sessionId":"own-ticket-session-000000001","message":"My own question"}`,
		&SupportViewer{UserID: ada, Email: "ada@scrowpoint.test", Name: "Ada Obi"})
	assertHandlerStatus(t, rec, http.StatusCreated)
	var created struct {
		Data services.SupportExchangeResponse `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	number := created.Data.Ticket.TicketNumber
	const want = "You can't handle your own support ticket. Ask another team member."

	do := func(call func(w http.ResponseWriter, r *http.Request), path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		call(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		return rec
	}
	base := "/api/admin/support/tickets/" + number
	cases := map[string]*httptest.ResponseRecorder{
		"reply": do(func(w http.ResponseWriter, r *http.Request) { h.ReplyToTicket(w, r, number, ada, "Ada Obi") }, base+"/reply", `{"text":"Hi"}`),
		"close": do(func(w http.ResponseWriter, r *http.Request) { h.SetTicketStatus(w, r, number, ada, "Ada Obi") }, base+"/status", `{"status":"closed"}`),
		"claim": do(func(w http.ResponseWriter, r *http.Request) { h.AssignTicket(w, r, number, ada, "Ada Obi") }, base+"/assign", `{"action":"claim"}`),
	}
	for name, rec := range cases {
		assertHandlerStatus(t, rec, http.StatusForbidden)
		if !strings.Contains(rec.Body.String(), want) {
			t.Fatalf("%s body = %s", name, rec.Body.String())
		}
	}

	rec = do(func(w http.ResponseWriter, r *http.Request) { h.ReplyToTicket(w, r, number, bola, "Bola Ade") }, base+"/reply", `{"text":"Hi, how can I help?"}`)
	assertHandlerStatus(t, rec, http.StatusCreated)
}
