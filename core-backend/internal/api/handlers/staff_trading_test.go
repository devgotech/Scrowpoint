package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// Staff accounts are refused with 403 (and a plain message) when they try to
// buy, sell, add a payout account, start an identity check or ask for an
// invite link; reading stays open.
func TestStaffRefusedWith403(t *testing.T) {
	ctx := t.Context()
	auth := services.NewAuthService()
	staff, err := auth.SignUp(ctx, services.SignUpInput{Email: "staff-403@example.com", Password: "test-pass-123", Name: "Staff Person"})
	if err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	staff.Role = db.RoleAdmin
	auth.Mu.Unlock()

	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	listing := &db.Listing{ID: uuid.New(), SellerID: uuid.New(), Status: db.ListingLive, Price: 100000, Currency: "NGN", Brand: "Apple", Model: "iPhone"}
	listings.ListingsByID[listing.ID] = listing

	check := func(name string, rec *httptest.ResponseRecorder) {
		t.Helper()
		assertHandlerStatus(t, rec, http.StatusForbidden)
		if !strings.Contains(rec.Body.String(), "Staff accounts") {
			t.Fatalf("%s: body %q does not explain", name, rec.Body.String())
		}
	}

	rec := httptest.NewRecorder()
	NewOrderHandler(orders).CreateOrder(rec, httptest.NewRequest(http.MethodPost, "/api/orders",
		strings.NewReader(`{"listingId":"`+listing.ID.String()+`"}`)), staff.ID)
	check("create order", rec)

	lh := NewListingHandler(listings)
	rec = httptest.NewRecorder()
	lh.HandleDraft(rec, httptest.NewRequest(http.MethodGet, "/api/listings/draft", nil), staff.ID)
	check("get draft", rec)
	rec = httptest.NewRecorder()
	lh.HandleDraft(rec, httptest.NewRequest(http.MethodPost, "/api/listings/draft", strings.NewReader(`{}`)), staff.ID)
	check("update draft", rec)

	rec = httptest.NewRecorder()
	NewKYCHandler(services.NewKYCService(auth, nil)).StartSmileIDSession(rec,
		httptest.NewRequest(http.MethodPost, "/api/kyc/smile/session", nil), staff.ID)
	check("start kyc", rec)

	founding := services.NewFoundingService(auth, services.NewWaitlistService())
	wh := NewWaitlistHandler(services.NewWaitlistService()).WithAccounts(founding)
	rec = httptest.NewRecorder()
	wh.ReferralStatus(rec, httptest.NewRequest(http.MethodGet, "/api/referrals/me", nil), staff.ID)
	check("referral status", rec)
}
