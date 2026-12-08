package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestQueueStampIgnoresOrderButNotChanges(t *testing.T) {
	a := stampOf([]string{"one", "two"})
	b := stampOf([]string{"two", "one"})
	if a != b {
		t.Fatalf("same items in another order gave %v and %v", a, b)
	}
	c := stampOf([]string{"one", "two", "three"})
	if c.Stamp == a.Stamp || c.Count != 3 {
		t.Fatalf("an added item must change the stamp: %v vs %v", c, a)
	}
	if stampOf([]string{"one", "TWO"}).Stamp == a.Stamp {
		t.Fatal("a changed item must change the stamp")
	}
}

func getQueueState(t *testing.T, h *AdminQueueStateHandler, isAdmin bool, etag string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/admin/queue-state", nil)
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	rec := httptest.NewRecorder()
	h.Get(rec, req, uuid.New(), db.RoleAdmin, isAdmin)
	return rec
}

func TestQueueStateAnswers304UntilAQueueChanges(t *testing.T) {
	support := services.NewSupportService()
	h := NewAdminQueueStateHandler(nil, nil, support, nil, nil)

	first := getQueueState(t, h, true, "")
	if first.Code != http.StatusOK {
		t.Fatalf("first check: %d", first.Code)
	}
	etag := first.Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}
	var body struct {
		Data AdminQueueStateData `json:"data"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if `"`+body.Data.Version+`"` != etag || body.Data.Queues["support"].Count != 0 {
		t.Fatalf("unexpected body %+v (etag %s)", body.Data, etag)
	}

	// Nothing changed: an empty 304, even a while later (the waiting time
	// of open tickets must not count as a change).
	again := getQueueState(t, h, true, etag)
	if again.Code != http.StatusNotModified || again.Body.Len() != 0 {
		t.Fatalf("unchanged check: %d with %d bytes", again.Code, again.Body.Len())
	}

	if _, err := support.CreateTicket(context.Background(), services.CreateSupportTicketInput{SessionID: "queue-state-session-000000001", InitialMessage: "Help"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond)
	if rec := getQueueState(t, h, true, ""); rec.Header().Get("ETag") == etag {
		t.Fatal("a new ticket must change the version")
	} else {
		etag = rec.Header().Get("ETag")
	}
	if rec := getQueueState(t, h, true, etag); rec.Code != http.StatusNotModified {
		t.Fatalf("a second of waiting changed the version: %d", rec.Code)
	}
	changed := getQueueState(t, h, true, `"stale"`)
	if changed.Code != http.StatusOK {
		t.Fatalf("stale version: %d", changed.Code)
	}
}

func TestMediatorsOnlySeeTheDisputeQueue(t *testing.T) {
	h := NewAdminQueueStateHandler(nil, nil, services.NewSupportService(), nil, nil)
	rec := getQueueState(t, h, false, "")
	var body struct {
		Data AdminQueueStateData `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if _, ok := body.Data.Queues["support"]; ok {
		t.Fatalf("a mediator got admin queues: %+v", body.Data.Queues)
	}
}
