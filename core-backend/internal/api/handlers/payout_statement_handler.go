package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// Statement emails a seller may send per day.
const (
	statementEmailsPerDay = 5
	statementEmailWindow  = 24 * time.Hour
)

// WithMailer lets the handler email payout statements.
func (h *PaymentHandler) WithMailer(mailer EmailDeliverer) *PaymentHandler {
	h.mailer = mailer
	return h
}

func (h *PaymentHandler) clock() time.Time {
	if h.now != nil {
		return h.now()
	}
	return time.Now()
}

// payoutPageRequested: any query parameter asks for the paged answer; none
// keeps the plain list older callers expect.
func payoutPageRequested(r *http.Request) bool { return len(r.URL.Query()) > 0 }

// GetPayoutsPage handles GET /api/payouts?limit=&cursor=&status=&q=.
func (h *PaymentHandler) GetPayoutsPage(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	q := r.URL.Query()
	query := services.PayoutPageQuery{Cursor: q.Get("cursor"), Status: q.Get("status"), Query: q.Get("q")}
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil {
			JSONError(w, http.StatusBadRequest, services.ErrBadPayoutLimit.Error())
			return
		}
		query.Limit = n
		if n == 0 {
			JSONError(w, http.StatusBadRequest, services.ErrBadPayoutLimit.Error())
			return
		}
	}
	if len(query.Query) > 100 {
		query.Query = query.Query[:100]
	}
	page, err := h.paymentService.PayoutHistoryPage(r.Context(), sellerID, query)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, page)
}

func (h *PaymentHandler) buildStatement(r *http.Request, sellerID uuid.UUID, from, to string) (*services.Statement, int, error) {
	period, err := services.ParseStatementPeriod(from, to, h.clock())
	if err != nil {
		return nil, http.StatusBadRequest, err
	}
	st, err := h.paymentService.BuildStatement(r.Context(), sellerID, period, h.clock())
	if err != nil {
		return nil, http.StatusInternalServerError, errors.New("we couldn't make your statement. Please try again")
	}
	return st, 0, nil
}

// DownloadStatement handles GET /api/payouts/statement?from=&to=&format=csv|pdf:
// the seller's payout statement for the period, as a file.
func (h *PaymentHandler) DownloadStatement(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	q := r.URL.Query()
	format := strings.ToLower(strings.TrimSpace(q.Get("format")))
	if format != "csv" && format != "pdf" {
		JSONError(w, http.StatusBadRequest, "Choose a PDF or a spreadsheet (CSV).")
		return
	}
	st, status, err := h.buildStatement(r, sellerID, q.Get("from"), q.Get("to"))
	if err != nil {
		JSONError(w, status, err.Error())
		return
	}
	var data []byte
	contentType := "text/csv; charset=utf-8"
	// A fixed word for the log, never the query value itself.
	logFormat := "csv"
	if format == "pdf" {
		logFormat = "pdf"
		data, err = st.PDF()
		contentType = "application/pdf"
	} else {
		data, err = st.CSV()
	}
	if err != nil {
		log.Printf("[PAYOUTS] statement %s for %s: %v", logFormat, sellerID, err)
		JSONError(w, http.StatusInternalServerError, "We couldn't make your statement. Please try again.")
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+st.Period.FileStem()+"."+format+`"`)
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

type emailStatementRequest struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Email string `json:"email"`
}

// EmailStatement handles POST /api/payouts/statement/email {from, to, email}:
// emails the statement as a PDF and a spreadsheet. At most five a day per
// seller. When the address isn't the account's own, the account's address is
// told where it went.
func (h *PaymentHandler) EmailStatement(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var in emailStatementRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	to := strings.TrimSpace(in.Email)
	if !services.ValidStatementEmail(to) {
		JSONError(w, http.StatusBadRequest, "Enter an email address like name@example.com.")
		return
	}
	if h.mailer == nil {
		JSONError(w, http.StatusServiceUnavailable, "We can't send emails right now. Download the statement instead.")
		return
	}
	period, err := services.ParseStatementPeriod(in.From, in.To, h.clock())
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !h.statementLimiter().allow(sellerID.String(), statementEmailsPerDay, statementEmailWindow) {
		JSONError(w, http.StatusTooManyRequests, "You can email up to 5 statements a day. Try again tomorrow, or download it instead.")
		return
	}
	st, err := h.paymentService.BuildStatement(r.Context(), sellerID, period, h.clock())
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "We couldn't make your statement. Please try again.")
		return
	}
	pdf, errPDF := st.PDF()
	csv, errCSV := st.CSV()
	if errPDF != nil || errCSV != nil {
		log.Printf("[PAYOUTS] statement files for %s: %v %v", sellerID, errPDF, errCSV)
		JSONError(w, http.StatusInternalServerError, "We couldn't make your statement. Please try again.")
		return
	}

	msg, err := renderEmail("", to, emails.PayoutStatement{
		UserName:   st.Name,
		Period:     st.Period.Label(),
		PaidOut:    services.Naira(st.PaidOut),
		OnTheWay:   services.Naira(st.OnTheWay),
		Deductions: services.Naira(st.Deductions),
		Count:      len(st.Rows),
	})
	if err != nil {
		log.Printf("[PAYOUTS] render statement email: %v", err)
		JSONError(w, http.StatusInternalServerError, "We couldn't send your statement. Please try again.")
		return
	}
	stem := st.Period.FileStem()
	msg.Attachments = []services.Attachment{
		{Filename: stem + ".pdf", ContentType: "application/pdf", Data: pdf},
		{Filename: stem + ".csv", ContentType: "text/csv", Data: csv},
	}
	if _, err := h.mailer.DeliverEmail(r, msg); err != nil {
		log.Printf("[PAYOUTS] send statement for %s: %v", sellerID, err)
		JSONError(w, http.StatusBadGateway, "We couldn't send the email. Please try again, or download the statement instead.")
		return
	}

	// Someone else's address: tell the account's own address where it went.
	if st.Email != "" && !strings.EqualFold(st.Email, to) {
		notice, err := renderEmail("", st.Email, emails.PayoutStatementSentElsewhere{
			UserName: st.Name, Period: st.Period.Label(), SentTo: to,
		})
		if err == nil {
			_, err = h.mailer.DeliverEmail(r, notice)
		}
		if err != nil {
			log.Printf("[PAYOUTS] statement notice for %s: %v", sellerID, err)
		}
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Sent to " + to + ".", "sentTo": to})
}

func (h *PaymentHandler) statementLimiter() *supportLimiter {
	h.limiterOnce.Do(func() { h.limiter = newSupportLimiter() })
	return h.limiter
}
