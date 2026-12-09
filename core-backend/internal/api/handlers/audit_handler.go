package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/services"

	"github.com/google/uuid"
)

// AuditHandler serves the staff audit log to admins.
type AuditHandler struct {
	store services.AuditStore
}

func NewAuditHandler(store services.AuditStore) *AuditHandler {
	return &AuditHandler{store: store}
}

// List handles GET /api/admin/audit: newest first, filtered by
// actor (user id), action (e.g. "dispute" or "dispute.ruled"), target (a
// record's id or an email), from and to (YYYY-MM-DD, to inclusive), and paged
// with before (the last entry's "at") and limit (up to 200).
func (h *AuditHandler) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if h == nil || h.store == nil {
		JSONError(w, http.StatusServiceUnavailable, "The audit log is not enabled")
		return
	}
	q := r.URL.Query()
	f := db.AuditFilter{
		Action:   strings.TrimSpace(q.Get("action")),
		TargetID: strings.ToLower(strings.TrimSpace(q.Get("target"))),
	}
	if raw := strings.TrimSpace(q.Get("actor")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			JSONError(w, http.StatusBadRequest, "actor must be a user id")
			return
		}
		f.ActorID = &id
	}
	for _, d := range []struct {
		name string
		into **time.Time
		next bool
	}{{"from", &f.From, false}, {"to", &f.To, true}} {
		raw := strings.TrimSpace(q.Get(d.name))
		if raw == "" {
			continue
		}
		day, err := time.Parse("2006-01-02", raw)
		if err != nil {
			JSONError(w, http.StatusBadRequest, d.name+" must be a date (YYYY-MM-DD)")
			return
		}
		if d.next {
			day = day.AddDate(0, 0, 1)
		}
		*d.into = &day
	}
	if raw := strings.TrimSpace(q.Get("before")); raw != "" {
		at, err := time.Parse(time.RFC3339Nano, raw)
		if err != nil {
			JSONError(w, http.StatusBadRequest, "before must be a time from an earlier page")
			return
		}
		f.Before = &at
	}
	if raw := q.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > db.MaxAuditPage {
			JSONError(w, http.StatusBadRequest, "limit must be from 1 to 200")
			return
		}
		f.Limit = n
	}
	entries, err := h.store.ListAuditEntries(r.Context(), f)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Could not read the audit log")
		return
	}
	limit := f.Limit
	if limit == 0 {
		limit = 50
	}
	response := map[string]interface{}{"entries": entries}
	if len(entries) == limit {
		response["nextBefore"] = entries[len(entries)-1].At.Format(time.RFC3339Nano)
	}
	JSONSuccess(w, http.StatusOK, response)
}
