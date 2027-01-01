package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func (f *shipFixture) sellerCancel(userID uuid.UUID, rawID, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	f.handler.SellerCancel(rec, httptest.NewRequest(http.MethodPost, "/api/orders/"+rawID+"/seller-cancel", strings.NewReader(body)), userID, rawID)
	return rec
}

func TestSellerCancelRoute(t *testing.T) {
	f := newShipFixture(t)
	id := f.order.ID.String()
	staff, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "cancel-staff@example.com", Password: "test-pass-123", Name: "Staff", Role: db.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	stranger, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "cancel-stranger@example.com", Password: "test-pass-123", Name: "Stranger"})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name   string
		user   uuid.UUID
		rawID  string
		body   string
		status int
	}{
		{"bad id", f.seller.ID, "nope", `{"reason":"cant_ship"}`, http.StatusBadRequest},
		{"bad body", f.seller.ID, id, `{`, http.StatusBadRequest},
		{"no reason", f.seller.ID, id, `{}`, http.StatusBadRequest},
		{"other without words", f.seller.ID, id, `{"reason":"other"}`, http.StatusBadRequest},
		{"buyer", f.buyer.ID, id, `{"reason":"cant_ship"}`, http.StatusForbidden},
		{"staff", staff.ID, id, `{"reason":"cant_ship"}`, http.StatusForbidden},
		{"someone else", stranger.ID, id, `{"reason":"cant_ship"}`, http.StatusNotFound},
		{"seller", f.seller.ID, id, `{"reason":"cant_ship"}`, http.StatusOK},
		{"again", f.seller.ID, id, `{"reason":"cant_ship"}`, http.StatusConflict},
	} {
		rec := f.sellerCancel(c.user, c.rawID, c.body)
		if rec.Code != c.status {
			t.Fatalf("%s: status %d, want %d (%s)", c.name, rec.Code, c.status, rec.Body.String())
		}
		if c.name == "seller" {
			var resp struct {
				Data services.SellerCancelResult `json:"data"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatal(err)
			}
			if resp.Data.Order == nil || resp.Data.Order.EscrowState != db.EscrowStateRefunded || resp.Data.ActiveStrikes != 1 || resp.Data.StrikesToPause != 3 {
				t.Fatalf("response = %s", rec.Body.String())
			}
		}
	}
	if got := f.state(t); got != db.EscrowStateRefunded {
		t.Fatalf("state = %s", got)
	}

	// The seller sees their strike; staff can list it and remove it with a note.
	rec := httptest.NewRecorder()
	f.handler.MyStrikes(rec, httptest.NewRequest(http.MethodGet, "/api/seller/strikes", nil), f.seller.ID)
	var mine struct {
		Data services.SellerStrikes `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &mine); err != nil || rec.Code != http.StatusOK || len(mine.Data.Strikes) != 1 {
		t.Fatalf("my strikes = %d %s", rec.Code, rec.Body.String())
	}
	strikeID := mine.Data.Strikes[0].ID.String()
	rec = httptest.NewRecorder()
	f.handler.AdminStrikes(rec, httptest.NewRequest(http.MethodGet, "/api/admin/users/x/strikes", nil), f.seller.ID.String())
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), strikeID) {
		t.Fatalf("admin strikes = %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "removedBy") {
		t.Fatalf("admin strikes before any removal = %s", rec.Body.String())
	}
	remove := func(user uuid.UUID, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		f.handler.AdminRemoveStrike(rec, httptest.NewRequest(http.MethodPost, "/api/admin/users/x/strikes/remove", strings.NewReader(body)), user, f.seller.ID.String())
		return rec
	}
	if rec := remove(staff.ID, `{"strikeId":"`+strikeID+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("remove without a note = %d", rec.Code)
	}
	if rec := remove(staff.ID, `{"strikeId":"`+strikeID+`","note":"Courier strike that week"}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"activeStrikes":0`) {
		t.Fatalf("remove = %d %s", rec.Code, rec.Body.String())
	}
	if rec := remove(staff.ID, `{"strikeId":"`+strikeID+`","note":"Courier strike that week"}`); rec.Code != http.StatusConflict {
		t.Fatalf("remove twice = %d", rec.Code)
	}
}
