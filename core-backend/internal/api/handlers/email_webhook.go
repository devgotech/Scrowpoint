package handlers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"core-backend/internal/services"
)

// resendWebhookTolerance is how old (or how far ahead) a signed webhook may
// be; older ones are refused so a captured request can't be replayed.
const resendWebhookTolerance = 5 * time.Minute

// EmailWebhookHandler takes Resend's delivery reports (POST
// /api/email/webhooks/resend): delivered, bounced and complained emails are
// counted in the email log, and a hard bounce or spam complaint stops further
// emails to that address. Resend signs each request (Svix); the signing secret
// is RESEND_WEBHOOK_SECRET ("whsec_...").
type EmailWebhookHandler struct {
	log    *services.EmailLog
	secret []byte
	now    func() time.Time

	mu   sync.Mutex
	seen map[string]time.Time // webhook ids already handled (Resend retries)
}

func NewEmailWebhookHandler(log *services.EmailLog) *EmailWebhookHandler {
	return NewEmailWebhookHandlerWithSecret(log, os.Getenv("RESEND_WEBHOOK_SECRET"))
}

func NewEmailWebhookHandlerWithSecret(emailLog *services.EmailLog, secret string) *EmailWebhookHandler {
	h := &EmailWebhookHandler{log: emailLog, now: time.Now, seen: map[string]time.Time{}}
	secret = strings.TrimSpace(secret)
	if secret != "" {
		decoded, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, "whsec_"))
		if err != nil {
			log.Printf("[EMAIL] RESEND_WEBHOOK_SECRET is not a valid signing secret; delivery reports are refused")
		} else {
			h.secret = decoded
		}
	}
	return h
}

// Configured reports whether delivery reports can be accepted.
func (h *EmailWebhookHandler) Configured() bool { return h != nil && len(h.secret) > 0 }

type resendWebhook struct {
	Type      string `json:"type"`
	CreatedAt string `json:"created_at"`
	Data      struct {
		To     []string        `json:"to"`
		Tags   json.RawMessage `json:"tags"`
		Bounce *struct {
			Type    string `json:"type"`
			SubType string `json:"subType"`
			Message string `json:"message"`
		} `json:"bounce"`
	} `json:"data"`
}

// tags reads Resend's tags, sent either as {"name": "value"} or as
// [{"name": ..., "value": ...}].
func (w resendWebhook) tags() map[string]string {
	out := map[string]string{}
	if len(w.Data.Tags) == 0 {
		return out
	}
	if err := json.Unmarshal(w.Data.Tags, &out); err == nil {
		return out
	}
	var list []struct {
		Name  string `json:"name"`
		Value string `json:"value"`
	}
	if err := json.Unmarshal(w.Data.Tags, &list); err == nil {
		for _, t := range list {
			out[t.Name] = t.Value
		}
	}
	return out
}

func (h *EmailWebhookHandler) Handle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if !h.Configured() {
		JSONError(w, http.StatusServiceUnavailable, "Email delivery reports are not set up")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 256<<10))
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Could not read the request")
		return
	}
	id := r.Header.Get("svix-id")
	if err := h.verify(id, r.Header.Get("svix-timestamp"), r.Header.Get("svix-signature"), body); err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	if h.alreadySeen(id) {
		JSONSuccess(w, http.StatusOK, map[string]bool{"duplicate": true})
		return
	}

	var event resendWebhook
	if err := json.Unmarshal(body, &event); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid webhook payload")
		return
	}
	result := ""
	permanent := true
	detail := ""
	switch event.Type {
	case "email.delivered":
		result = services.EmailResultDelivered
	case "email.bounced":
		result = services.EmailResultBounced
		if b := event.Data.Bounce; b != nil {
			permanent = !strings.EqualFold(b.Type, "Transient")
			detail = strings.TrimSpace(strings.Join([]string{b.Type, b.SubType, b.Message}, " "))
		}
	case "email.complained":
		result = services.EmailResultComplained
		detail = "Marked as spam"
	default:
		// Sent, opened, clicked and the rest aren't tracked.
		JSONSuccess(w, http.StatusOK, map[string]bool{"ignored": true})
		return
	}
	at, err := time.Parse(time.RFC3339Nano, event.CreatedAt)
	if err != nil {
		at = h.now()
	}
	tags := event.tags()
	for _, to := range event.Data.To {
		h.log.RecordDelivery(services.DeliveryEvent{
			Result: result, To: to, Category: services.EmailCategory(tags["category"]), Template: tags["template"],
			Detail: detail, Permanent: permanent, At: at,
		})
	}
	JSONSuccess(w, http.StatusOK, map[string]bool{"recorded": true})
}

// verify checks Resend's Svix signature: base64(HMAC-SHA256(secret,
// id + "." + timestamp + "." + body)), one of the space-separated "v1,..."
// values in the signature header.
func (h *EmailWebhookHandler) verify(id, timestamp, signatures string, body []byte) error {
	if id == "" || timestamp == "" || signatures == "" {
		return errors.New("missing webhook signature")
	}
	sec, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil {
		return errors.New("invalid webhook timestamp")
	}
	sent := time.Unix(sec, 0)
	if d := h.now().Sub(sent); d > resendWebhookTolerance || d < -resendWebhookTolerance {
		return errors.New("webhook timestamp is too old")
	}
	mac := hmac.New(sha256.New, h.secret)
	mac.Write([]byte(id + "." + timestamp + "."))
	mac.Write(body)
	expected := mac.Sum(nil)
	for _, part := range strings.Fields(signatures) {
		version, sig, ok := strings.Cut(part, ",")
		if !ok || version != "v1" {
			continue
		}
		got, err := base64.StdEncoding.DecodeString(sig)
		if err == nil && hmac.Equal(got, expected) {
			return nil
		}
	}
	return errors.New("invalid webhook signature")
}

func (h *EmailWebhookHandler) alreadySeen(id string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := h.now()
	for k, at := range h.seen {
		if now.Sub(at) > time.Hour {
			delete(h.seen, k)
		}
	}
	if _, ok := h.seen[id]; ok {
		return true
	}
	h.seen[id] = now
	return false
}
