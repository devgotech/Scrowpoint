package services

import (
	"log"
	"sort"
	"strings"
	"sync"
	"time"
)

// Email send results recorded in the log.
const (
	EmailResultSent    = "sent"    // handed to the SMTP server
	EmailResultPreview = "preview" // development without SMTP: shown in the API response instead
	EmailResultFailed  = "failed"
)

const emailLogRecentLimit = 500

// EmailEvent is one send in the email log. The recipient is stored masked
// (j***@example.com); full addresses are never kept here.
type EmailEvent struct {
	At       time.Time     `json:"at"`
	Category EmailCategory `json:"category"`
	Template string        `json:"template"`
	Result   string        `json:"result"`
	To       string        `json:"to"`
	Error    string        `json:"error,omitempty"`
}

// EmailDayCount is the number of sends on one day for one category, template
// and result.
type EmailDayCount struct {
	Day      string        `json:"day"` // YYYY-MM-DD, UTC
	Category EmailCategory `json:"category"`
	Template string        `json:"template"`
	Result   string        `json:"result"`
	Count    int           `json:"count"`
}

// EmailLog keeps per-day send counts and the most recent sends, for analytics
// and troubleshooting. It is persisted with the other service state.
type EmailLog struct {
	mu     sync.RWMutex
	counts map[string]int // key: day|category|template|result
	recent []EmailEvent   // newest last, at most emailLogRecentLimit
	// suppressed: addresses we stopped emailing (key: lower-case address).
	suppressed map[string]EmailSuppression
	now        func() time.Time
}

func NewEmailLog() *EmailLog {
	return &EmailLog{counts: map[string]int{}, suppressed: map[string]EmailSuppression{}, now: time.Now}
}

// MaskEmail shows enough of an address to recognise it: j***@example.com.
func MaskEmail(email string) string {
	at := strings.LastIndex(email, "@")
	if at <= 0 {
		return "***"
	}
	return email[:1] + "***" + email[at:]
}

// Record logs one send. Errors are reduced to their first line.
func (l *EmailLog) Record(msg EmailMessage, result string, sendErr error) {
	if l == nil {
		return
	}
	event := EmailEvent{
		At:       l.now().UTC(),
		Category: msg.Category,
		Template: msg.Template,
		Result:   result,
		To:       MaskEmail(msg.To),
	}
	if sendErr != nil {
		event.Error = strings.SplitN(sendErr.Error(), "\n", 2)[0]
	}
	key := strings.Join([]string{event.At.Format("2006-01-02"), string(event.Category), event.Template, result}, "|")

	l.mu.Lock()
	l.counts[key]++
	l.recent = append(l.recent, event)
	if len(l.recent) > emailLogRecentLimit {
		l.recent = append([]EmailEvent(nil), l.recent[len(l.recent)-emailLogRecentLimit:]...)
	}
	l.mu.Unlock()

	// One line per send in the service logs (Render), without the full address.
	log.Printf("[EMAIL] category=%s template=%s result=%s to=%s", sanitizeForLog(string(event.Category)),
		sanitizeForLog(event.Template), result, sanitizeForLog(event.To))
}

// EmailStats summarises the log for the last `days` days (1–365).
type EmailStats struct {
	Days       int                              `json:"days"`
	Totals     map[string]int                   `json:"totals"`     // by result
	ByCategory map[EmailCategory]map[string]int `json:"byCategory"` // category -> result -> count
	ByTemplate map[string]map[string]int        `json:"byTemplate"` // template -> result -> count
	Daily      []EmailDayCount                  `json:"daily"`
	Recent     []EmailEvent                     `json:"recent"` // newest first, at most 50
	// Suppressed: addresses we stopped emailing, newest first.
	Suppressed []EmailSuppression `json:"suppressed"`
}

func (l *EmailLog) Stats(days int) EmailStats {
	if days < 1 {
		days = 1
	}
	if days > 365 {
		days = 365
	}
	cutoff := l.now().UTC().AddDate(0, 0, -(days - 1)).Format("2006-01-02")
	stats := EmailStats{
		Days:       days,
		Totals:     map[string]int{},
		ByCategory: map[EmailCategory]map[string]int{},
		ByTemplate: map[string]map[string]int{},
		Daily:      []EmailDayCount{},
		Recent:     []EmailEvent{},
	}

	l.mu.RLock()
	defer l.mu.RUnlock()
	for key, count := range l.counts {
		parts := strings.SplitN(key, "|", 4)
		if len(parts) != 4 || parts[0] < cutoff {
			continue
		}
		day, category, template, result := parts[0], EmailCategory(parts[1]), parts[2], parts[3]
		stats.Totals[result] += count
		if stats.ByCategory[category] == nil {
			stats.ByCategory[category] = map[string]int{}
		}
		stats.ByCategory[category][result] += count
		if stats.ByTemplate[template] == nil {
			stats.ByTemplate[template] = map[string]int{}
		}
		stats.ByTemplate[template][result] += count
		stats.Daily = append(stats.Daily, EmailDayCount{Day: day, Category: category, Template: template, Result: result, Count: count})
	}
	sort.Slice(stats.Daily, func(i, j int) bool {
		a, b := stats.Daily[i], stats.Daily[j]
		if a.Day != b.Day {
			return a.Day < b.Day
		}
		if a.Category != b.Category {
			return a.Category < b.Category
		}
		if a.Template != b.Template {
			return a.Template < b.Template
		}
		return a.Result < b.Result
	})
	for i := len(l.recent) - 1; i >= 0 && len(stats.Recent) < 50; i-- {
		stats.Recent = append(stats.Recent, l.recent[i])
	}
	stats.Suppressed = make([]EmailSuppression, 0, len(l.suppressed))
	for _, s := range l.suppressed {
		stats.Suppressed = append(stats.Suppressed, s)
	}
	sort.Slice(stats.Suppressed, func(i, j int) bool { return stats.Suppressed[i].At.After(stats.Suppressed[j].At) })
	return stats
}

// emailLogState is the persisted form of the log.
type emailLogState struct {
	Counts     map[string]int
	Recent     []EmailEvent
	Suppressed map[string]EmailSuppression `json:",omitempty"`
}

func (l *EmailLog) exportState() emailLogState {
	l.mu.RLock()
	defer l.mu.RUnlock()
	counts := make(map[string]int, len(l.counts))
	for k, v := range l.counts {
		counts[k] = v
	}
	suppressed := make(map[string]EmailSuppression, len(l.suppressed))
	for k, v := range l.suppressed {
		suppressed[k] = v
	}
	return emailLogState{Counts: counts, Recent: append([]EmailEvent(nil), l.recent...), Suppressed: suppressed}
}

func (l *EmailLog) restoreState(state emailLogState) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if state.Counts != nil {
		l.counts = state.Counts
	}
	if state.Recent != nil {
		l.recent = state.Recent
	}
	if state.Suppressed != nil {
		l.suppressed = state.Suppressed
	}
}
