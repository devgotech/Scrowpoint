package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/db"
	"core-backend/internal/services"
)

// TestDeliveryFlowThroughRouter walks one order through the real router:
// the seller ships, the buyer says it arrived (starting the 48h), the buyer
// releases payment, and the release is in the ledger. Each step is refused
// to the wrong person and at the wrong time.
func TestDeliveryFlowThroughRouter(t *testing.T) {
	t.Setenv("ENV", "test")
	t.Setenv("S3_PRIVATE_BUCKET_NAME", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")
	ctx := context.Background()

	auth := services.NewAuthService()
	buyer, err := auth.SignUp(ctx, services.SignUpInput{Email: "flow-buyer@example.com", Password: "test-pass-123", Name: "Flow Buyer"})
	if err != nil {
		t.Fatalf("create buyer: %v", err)
	}
	seller, err := auth.SignUp(ctx, services.SignUpInput{Email: "flow-seller@example.com", Password: "test-pass-123", Name: "Flow Seller"})
	if err != nil {
		t.Fatalf("create seller: %v", err)
	}
	tokens := middleware.NewAuthMiddleware("flow-test-secret")
	buyerToken, err := tokens.GenerateToken(buyer, uuid.New(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	sellerToken, err := tokens.GenerateToken(seller, uuid.New(), time.Hour)
	if err != nil {
		t.Fatal(err)
	}

	listings := services.NewListingService(auth)
	listing := &db.Listing{ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive, Price: 400000, Currency: "NGN", Brand: "Apple", Model: "iPhone 14"}
	listings.ListingsByID[listing.ID] = listing
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	disputes := services.NewDisputeService(orders, escrow, auth)
	kyc := services.NewKYCService(auth, nil)
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokens),
		handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(kyc),
		handlers.NewListingHandler(listings),
		handlers.NewOrderHandler(orders),
		handlers.NewEscrowHandler(escrow),
		handlers.NewPaymentHandler(services.NewPaymentService("", escrow, orders, auth)),
		handlers.NewDisputeHandler(disputes),
		handlers.NewAdminHandler(disputes, services.NewModerationService(auth, disputes, orders, kyc), handlers.NewMediaHandler()),
		handlers.NewNotificationHandler(services.NewNotificationService()),
		tokens,
		handlers.NewMediaHandler(),
	)

	call := func(method, path, token, body string) (int, string) {
		t.Helper()
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Authorization", "Bearer "+token)
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, request)
		return recorder.Code, recorder.Body.String()
	}
	expect := func(step string, got int, body string, want int) {
		t.Helper()
		if got != want {
			t.Fatalf("%s: status = %d, want %d; body: %s", step, got, want, body)
		}
	}

	code, body := call(http.MethodPost, "/api/orders", buyerToken, `{"listingId":"`+listing.ID.String()+`","fulfillmentMethod":"shipping","deliveryAddress":{"name":"Ada Obi","phone":"08031234567","street":"12 Allen Avenue","city":"Ikeja","state":"Lagos"}}`)
	expect("create order", code, body, http.StatusCreated)
	var created struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil || created.Data.ID == "" {
		t.Fatalf("create order body: %s", body)
	}
	orderID := uuid.MustParse(created.Data.ID)
	base := "/api/orders/" + orderID.String()

	// Paystack confirms the payment (the webhook path calls FundEscrow).
	if _, err := escrow.FundEscrow(ctx, orderID, buyer.ID, db.PaymentMethodCard, "PSK-flow"); err != nil {
		t.Fatalf("FundEscrow: %v", err)
	}

	code, body = call(http.MethodPost, base+"/received", buyerToken, "")
	expect("received before shipping", code, body, http.StatusConflict)

	code, body = call(http.MethodPost, base+"/ship", sellerToken,
		`{"carrier":"GIG","trackingNumber":"GIG-555","packingPhotoKeys":["`+services.ShippingProofFolder+"/"+seller.ID.String()+"/"+uuid.NewString()+`.jpg"]}`)
	expect("ship", code, body, http.StatusOK)

	code, body = call(http.MethodPost, base+"/received", sellerToken, "")
	expect("seller marks received", code, body, http.StatusForbidden)
	code, body = call(http.MethodPost, base+"/release", buyerToken, "")
	expect("release before received", code, body, http.StatusConflict)

	code, body = call(http.MethodGet, base+"/tracking", buyerToken, "")
	expect("tracking in transit", code, body, http.StatusOK)
	if !strings.Contains(body, `"canMarkReceived":true`) {
		t.Fatalf("buyer can't mark received in transit: %s", body)
	}

	code, body = call(http.MethodPost, base+"/received", buyerToken, "")
	expect("received", code, body, http.StatusOK)
	if !strings.Contains(body, `"escrowState":"inspection_period"`) || !strings.Contains(body, `"inspectionExpiresAt"`) {
		t.Fatalf("received did not start the 48h: %s", body)
	}

	code, body = call(http.MethodGet, base+"/tracking", buyerToken, "")
	expect("tracking in inspection", code, body, http.StatusOK)
	if !strings.Contains(body, `"canConfirmReceipt":true`) || !strings.Contains(body, `"canMarkReceived":false`) {
		t.Fatalf("tracking during inspection: %s", body)
	}

	code, body = call(http.MethodPost, base+"/release", sellerToken, "")
	expect("seller releases", code, body, http.StatusForbidden)
	code, body = call(http.MethodPost, base+"/release", buyerToken, "")
	expect("release", code, body, http.StatusOK)
	if !strings.Contains(body, `"escrowState":"completed"`) {
		t.Fatalf("release did not complete the order: %s", body)
	}
	code, body = call(http.MethodPost, base+"/release", buyerToken, "")
	expect("second release", code, body, http.StatusConflict)

	code, body = call(http.MethodGet, "/api/escrow/"+orderID.String()+"/ledger", buyerToken, "")
	expect("ledger", code, body, http.StatusOK)
	if strings.Count(body, `"`+string(db.EscrowTxRelease)+`"`) != 1 {
		t.Fatalf("ledger should hold exactly one release: %s", body)
	}
	if listing.Status != db.ListingSold {
		t.Fatalf("listing status = %s, want sold", listing.Status)
	}
}
