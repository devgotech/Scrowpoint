package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func (f *shipFixture) cancelRequest(userID uuid.UUID, method, rawID, action, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	f.handler.CancelRequest(rec, httptest.NewRequest(method, "/api/orders/"+rawID+"/cancel-request", strings.NewReader(body)), userID, rawID, action)
	return rec
}

func TestCancelRequestRoutes(t *testing.T) {
	f := newShipFixture(t)
	id := f.order.ID.String()
	staff, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "mc-staff@example.com", Password: "test-pass-123", Name: "Staff", Role: db.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	stranger, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "mc-stranger@example.com", Password: "test-pass-123", Name: "Stranger"})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name          string
		user          uuid.UUID
		method, rawID string
		action, body  string
		status        int
		bodyHas       string
	}{
		{"bad id", f.buyer.ID, http.MethodGet, "nope", "", "", http.StatusBadRequest, ""},
		{"staff reads", staff.ID, http.MethodGet, id, "", "", http.StatusForbidden, ""},
		{"stranger reads", stranger.ID, http.MethodGet, id, "", "", http.StatusNotFound, ""},
		{"buyer reads", f.buyer.ID, http.MethodGet, id, "", "", http.StatusOK, `"canAsk":true`},
		{"wrong method", f.buyer.ID, http.MethodPut, id, "", "", http.StatusMethodNotAllowed, ""},
		{"bad body", f.buyer.ID, http.MethodPost, id, "", "{", http.StatusBadRequest, ""},
		{"long note", f.buyer.ID, http.MethodPost, id, "", `{"note":"` + strings.Repeat("a", 301) + `"}`, http.StatusBadRequest, ""},
		{"staff asks", staff.ID, http.MethodPost, id, "", `{}`, http.StatusForbidden, ""},
		{"stranger asks", stranger.ID, http.MethodPost, id, "", `{}`, http.StatusNotFound, ""},
		{"nothing to answer", f.seller.ID, http.MethodPost, id, "accept", "", http.StatusConflict, ""},
		{"buyer asks", f.buyer.ID, http.MethodPost, id, "", `{"note":"Changed my mind"}`, http.StatusCreated, `"mine":true`},
		{"asks twice", f.seller.ID, http.MethodPost, id, "", `{}`, http.StatusConflict, ""},
		{"own accept", f.buyer.ID, http.MethodPost, id, "accept", "", http.StatusForbidden, ""},
		{"seller sees it", f.seller.ID, http.MethodGet, id, "", "", http.StatusOK, `"mine":false`},
		{"stranger accepts", stranger.ID, http.MethodPost, id, "accept", "", http.StatusNotFound, ""},
		{"other action", f.seller.ID, http.MethodPost, id, "explode", "", http.StatusMethodNotAllowed, ""},
		{"seller declines", f.seller.ID, http.MethodPost, id, "decline", "", http.StatusOK, `"declined"`},
		{"seller asks", f.seller.ID, http.MethodPost, id, "", `{}`, http.StatusCreated, ""},
		{"asker withdraws", f.seller.ID, http.MethodPost, id, "withdraw", "", http.StatusOK, `"withdrawn"`},
		{"buyer asks again", f.buyer.ID, http.MethodPost, id, "", `{}`, http.StatusCreated, ""},
		{"other side can't withdraw", f.seller.ID, http.MethodPost, id, "withdraw", "", http.StatusForbidden, ""},
		{"seller accepts", f.seller.ID, http.MethodPost, id, "accept", "", http.StatusOK, `"refunded"`},
		{"accepts again", f.seller.ID, http.MethodPost, id, "accept", "", http.StatusConflict, ""},
		{"asks after", f.buyer.ID, http.MethodPost, id, "", `{}`, http.StatusConflict, ""},
	} {
		rec := f.cancelRequest(c.user, c.method, c.rawID, c.action, c.body)
		if rec.Code != c.status || !strings.Contains(rec.Body.String(), c.bodyHas) {
			t.Fatalf("%s: status %d, want %d, body %s", c.name, rec.Code, c.status, rec.Body.String())
		}
	}
	if got := f.state(t); got != db.EscrowStateRefunded {
		t.Fatalf("state = %s, want refunded", got)
	}
}
