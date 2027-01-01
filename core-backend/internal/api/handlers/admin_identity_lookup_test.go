package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// The identity lookup finds an account by its email or by its ID.
func TestIdentityLookupByEmailOrAccountID(t *testing.T) {
	auth := services.NewAuthService()
	user, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "lookup-seller@example.com", Password: "test-pass-123", Name: "Lookup Seller",
	})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	h := NewAdminIdentityHandler(auth, services.NewKYCService(auth, nil), services.NewPaymentService("", escrow, orders, auth))

	lookup := func(value string) (int, string) {
		rec := httptest.NewRecorder()
		h.Lookup(rec, httptest.NewRequest(http.MethodGet, "/api/admin/identity/lookup?email="+url.QueryEscape(value), nil))
		var body struct {
			Data struct {
				User struct {
					ID string `json:"id"`
				} `json:"user"`
			} `json:"data"`
			Error *string `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("lookup %q: body is not JSON: %v", value, err)
		}
		if body.Error != nil {
			return rec.Code, *body.Error
		}
		return rec.Code, body.Data.User.ID
	}

	for _, value := range []string{"lookup-seller@example.com", " Lookup-Seller@Example.com ", user.ID.String(), strings.ToUpper(user.ID.String())} {
		if code, id := lookup(value); code != http.StatusOK || id != user.ID.String() {
			t.Errorf("lookup %q = %d %q; want the account", value, code, id)
		}
	}
	if code, msg := lookup(uuid.NewString()); code != http.StatusNotFound || msg != "No account has that ID" {
		t.Errorf("lookup of an unknown ID = %d %q", code, msg)
	}
	if code, msg := lookup("nobody@example.com"); code != http.StatusNotFound || msg != "No account uses that email" {
		t.Errorf("lookup of an unknown email = %d %q", code, msg)
	}
	if code, _ := lookup("  "); code != http.StatusBadRequest {
		t.Errorf("lookup of nothing = %d; want 400", code)
	}
}
