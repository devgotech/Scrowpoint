package services

import (
	"sort"
	"strings"
	"time"
)

// What Resend reports after a send (its webhook), recorded in the email log
// next to the send results.
const (
	EmailResultDelivered  = "delivered"
	EmailResultBounced    = "bounced"
	EmailResultComplained = "complained"
	// EmailResultSuppressed: not sent, because the address bounced or its
	// owner marked an earlier email as spam.
	EmailResultSuppressed = "suppressed"
)

// EmailSuppression is an address we stopped emailing. A hard bounce stops
// every email (the address doesn't take mail); a spam complaint stops all but
// security emails (sign-in codes, password resets), which the person asked for.
type EmailSuppression struct {
	Email    string        `json:"email"`
	Reason   string        `json:"reason"` // EmailResultBounced or EmailResultComplained
	Detail   string        `json:"detail,omitempty"`
	Category EmailCategory `json:"category,omitempty"`
	Template string        `json:"template,omitempty"`
	At       time.Time     `json:"at"`
}

// DeliveryEvent is one report from the email provider about an email we sent.
type DeliveryEvent struct {
	Result   string // EmailResultDelivered, EmailResultBounced or EmailResultComplained
	To       string
	Category EmailCategory
	Template string
	Detail   string
	// Permanent is false for a bounce the provider says is temporary (a full
	// mailbox); those are counted but don't stop future emails.
	Permanent bool
	At        time.Time
}

func normalizeEmailKey(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// RecordDelivery counts a delivery report and, for a permanent bounce or a
// spam complaint, stops emailing the address.
func (l *EmailLog) RecordDelivery(ev DeliveryEvent) {
	if l == nil || ev.To == "" {
		return
	}
	at := ev.At
	if at.IsZero() {
		at = l.now()
	}
	at = at.UTC()
	category := ev.Category
	if category == "" {
		category = "unknown"
	}
	template := ev.Template
	if template == "" {
		template = "unknown"
	}
	event := EmailEvent{At: at, Category: category, Template: template, Result: ev.Result, To: MaskEmail(ev.To)}
	if ev.Detail != "" {
		event.Error = strings.SplitN(ev.Detail, "\n", 2)[0]
	}
	key := strings.Join([]string{at.Format("2006-01-02"), string(category), template, ev.Result}, "|")

	l.mu.Lock()
	defer l.mu.Unlock()
	l.counts[key]++
	// Deliveries are the normal case; only problems go in the recent list.
	if ev.Result != EmailResultDelivered {
		l.recent = append(l.recent, event)
		if len(l.recent) > emailLogRecentLimit {
			l.recent = append([]EmailEvent(nil), l.recent[len(l.recent)-emailLogRecentLimit:]...)
		}
	}
	stop := ev.Result == EmailResultComplained || (ev.Result == EmailResultBounced && ev.Permanent)
	if !stop {
		return
	}
	if l.suppressed == nil {
		l.suppressed = map[string]EmailSuppression{}
	}
	addr := normalizeEmailKey(ev.To)
	// A bounce outranks a complaint: it stops every email.
	if existing, ok := l.suppressed[addr]; ok && existing.Reason == EmailResultBounced {
		return
	}
	l.suppressed[addr] = EmailSuppression{
		Email: addr, Reason: ev.Result, Detail: event.Error, Category: ev.Category, Template: ev.Template, At: at,
	}
}

// Blocked says whether an email to msg.To must not be sent, and why.
func (l *EmailLog) Blocked(msg EmailMessage) (bool, string) {
	if l == nil {
		return false, ""
	}
	l.mu.RLock()
	s, ok := l.suppressed[normalizeEmailKey(msg.To)]
	l.mu.RUnlock()
	if !ok {
		return false, ""
	}
	if s.Reason == EmailResultBounced {
		return true, "emails to this address bounced"
	}
	if msg.Category == EmailSecurity {
		return false, ""
	}
	return true, "this person marked one of our emails as spam"
}

// Suppressions lists the addresses we stopped emailing, newest first.
func (l *EmailLog) Suppressions() []EmailSuppression {
	if l == nil {
		return nil
	}
	l.mu.RLock()
	out := make([]EmailSuppression, 0, len(l.suppressed))
	for _, s := range l.suppressed {
		out = append(out, s)
	}
	l.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out
}

// Unsuppress lets an address get emails again (an admin confirmed it's fixed).
func (l *EmailLog) Unsuppress(email string) bool {
	if l == nil {
		return false
	}
	addr := normalizeEmailKey(email)
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, ok := l.suppressed[addr]; !ok {
		return false
	}
	delete(l.suppressed, addr)
	return true
}
