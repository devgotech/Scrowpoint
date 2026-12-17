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

// shipToForTest is a valid delivery address for the seller's own courier.
func shipToForTest() *db.CourierAddress {
	return &db.CourierAddress{Name: "Ada Obi", Phone: "08031234567", Street: "12 Allen Avenue", City: "Ikeja", State: "Lagos"}
}

// shipToJSON is that address as a JSON field of an order request.
const shipToJSON = `"deliveryAddress":{"name":"Ada Obi","phone":"08031234567","street":"12 Allen Avenue","city":"Ikeja","state":"Lagos"}`

func TestDeliveryAddressRoute(t *testing.T) {
	ctx := context.Background()
	auth := services.NewAuthService()
	signUp := func(email string, role db.UserRole) *db.User {
		u, err := auth.SignUp(ctx, services.SignUpInput{Email: email, Password: "test-pass-123", Name: "Address Test"})
		if err != nil {
			t.Fatalf("SignUp %s: %v", email, err)
		}
		auth.Mu.Lock()
		auth.UsersByID[u.ID].Role = role
		auth.Mu.Unlock()
		return u
	}
	buyer := signUp("addr-buyer@example.com", db.RoleBuyer)
	seller := signUp("addr-seller@example.com", db.RoleSeller)
	stranger := signUp("addr-stranger@example.com", db.RoleBuyer)
	admin := signUp("addr-admin@example.com", db.RoleAdmin)

	listings := services.NewListingService(auth)
	listing := &db.Listing{ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive, Price: 150000, Currency: "NGN", Brand: "Apple", Model: "iPhone 13"}
	listings.ListingsByID[listing.ID] = listing
	orders := services.NewOrderService(listings, auth)
	handler := NewOrderHandler(orders)

	// Creating the order without an address is a 400 with a plain message.
	rec := httptest.NewRecorder()
	handler.CreateOrder(rec, httptest.NewRequest(http.MethodPost, "/api/orders",
		strings.NewReader(`{"listingId":"`+listing.ID.String()+`","fulfillmentMethod":"shipping"}`)), buyer.ID)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "delivery address") {
		t.Fatalf("create without an address = %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	handler.CreateOrder(rec, httptest.NewRequest(http.MethodPost, "/api/orders",
		strings.NewReader(`{"listingId":"`+listing.ID.String()+`","fulfillmentMethod":"shipping",`+shipToJSON+`}`)), buyer.ID)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create with an address = %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "Allen Avenue") {
		t.Fatal("the order response carries the address")
	}
	var created struct {
		Data db.Order `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	orderID := created.Data.ID

	get := func(user uuid.UUID, id string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		handler.GetDeliveryAddress(rec, httptest.NewRequest(http.MethodGet, "/api/orders/"+id+"/delivery-address", nil), user, id)
		return rec
	}
	expect := func(stage string, user *db.User, code int) {
		t.Helper()
		rec := get(user.ID, orderID.String())
		if rec.Code != code {
			t.Fatalf("%s: %s = %d %s, want %d", stage, user.Email, rec.Code, rec.Body.String(), code)
		}
		if code == http.StatusOK {
			if !strings.Contains(rec.Body.String(), "12 Allen Avenue") || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("%s: %s body %s, cache %q", stage, user.Email, rec.Body.String(), rec.Header().Get("Cache-Control"))
			}
		} else if strings.Contains(rec.Body.String(), "Allen Avenue") {
			t.Fatalf("%s: %s refused but saw the address", stage, user.Email)
		}
	}
	expect("unpaid", buyer, http.StatusOK)
	expect("unpaid", admin, http.StatusOK)
	expect("unpaid", seller, http.StatusForbidden)
	expect("unpaid", stranger, http.StatusForbidden)

	escrow := services.NewEscrowService(orders, auth)
	if _, err := escrow.FundEscrow(ctx, orderID, buyer.ID, db.PaymentMethodCard, "ref-addr"); err != nil {
		t.Fatalf("FundEscrow: %v", err)
	}
	expect("paid", seller, http.StatusOK)
	expect("paid", buyer, http.StatusOK)
	expect("paid", stranger, http.StatusForbidden)

	if rec := get(buyer.ID, "not-a-uuid"); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad id = %d", rec.Code)
	}
	if rec := get(buyer.ID, uuid.NewString()); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown order = %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	handler.GetDeliveryAddress(rec, httptest.NewRequest(http.MethodPost, "/api/orders/"+orderID.String()+"/delivery-address", nil), buyer.ID, orderID.String())
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST = %d", rec.Code)
	}
}
