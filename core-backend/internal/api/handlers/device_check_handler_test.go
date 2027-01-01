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

func TestUploadTargetForShippingProof(t *testing.T) {
	handler := &MediaHandler{privateBucket: "private-media", publicBucket: "public-media", photoLimitMB: 3}
	target, err := handler.uploadTarget(purposeShippingProof, "image/jpeg")
	if err != nil {
		t.Fatalf("uploadTarget: %v", err)
	}
	if target.folder != services.ShippingProofFolder || target.bucket != "private-media" || target.public || !target.checkPhoto || target.maxBytes != 3*1024*1024 {
		t.Fatalf("unexpected target: %+v", target)
	}
	for _, contentType := range []string{"image/png", "video/mp4"} {
		if _, err := handler.uploadTarget(purposeShippingProof, contentType); err == nil {
			t.Errorf("shipping proof accepted %s", contentType)
		}
	}
	// Proof photos can be presigned for viewing; anything else still can't.
	if err := validatePrivateEvidenceKey(testProofKey(uuid.New())); err == nil {
		t.Error("evidence key check now accepts photos")
	}
	if !services.IsProofKey(testProofKey(uuid.New())) {
		t.Error("proof key refused")
	}
}

func TestDeviceCheckIsForTheOrderParties(t *testing.T) {
	ctx := context.Background()
	auth := services.NewAuthService()
	signUp := func(email string) *db.User {
		user, err := auth.SignUp(ctx, services.SignUpInput{Email: email, Password: "test-pass-123", Name: "Device Check"})
		if err != nil {
			t.Fatal(err)
		}
		return user
	}
	buyer, seller, stranger := signUp("dc-buyer@example.com"), signUp("dc-seller@example.com"), signUp("dc-stranger@example.com")
	listings := services.NewListingService(auth)
	listing := &db.Listing{ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive, Price: 1000, Currency: "NGN", IMEI: "490154203237518", IMEILast4: "7518"}
	listings.ListingsByID[listing.ID] = listing
	orders := services.NewOrderService(listings, auth)
	order, err := orders.CreateOrder(ctx, buyer.ID, services.CreateOrderInput{ListingID: listing.ID, DeliveryAddress: shipToForTest()})
	if err != nil {
		t.Fatal(err)
	}
	escrow := services.NewEscrowService(orders, auth)
	if _, err := escrow.FundEscrow(ctx, order.ID, buyer.ID, db.PaymentMethodCard, "ref-dc"); err != nil {
		t.Fatal(err)
	}
	if _, err := escrow.TransitionToInTransit(ctx, order.ID, seller.ID, "GIG-1", "GIG",
		services.ShipmentProof{PackingPhotoKeys: []string{testProofKey(seller.ID)}, IMEILast4: "7518"}); err != nil {
		t.Fatal(err)
	}
	handler := NewDisputeHandler(services.NewDisputeService(orders, escrow, auth))

	get := func(userID uuid.UUID, role db.UserRole) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		handler.GetDeviceCheck(rec, httptest.NewRequest(http.MethodGet, "/api/orders/"+order.ID.String()+"/device-check", nil), userID, role)
		return rec
	}

	rec := get(buyer.ID, db.RoleBuyer)
	assertHandlerStatus(t, rec, http.StatusOK)
	var resp struct {
		Data struct {
			ViewerRole       string       `json:"viewerRole"`
			ListingIMEILast4 string       `json:"listingImeiLast4"`
			ShippedIMEILast4 string       `json:"shippedImeiLast4"`
			PackingPhotos    []proofPhoto `json:"packingPhotos"`
			IMEI             string       `json:"imei"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Data.ViewerRole != "buyer" || resp.Data.ListingIMEILast4 != "7518" || resp.Data.ShippedIMEILast4 != "7518" || len(resp.Data.PackingPhotos) != 1 {
		t.Fatalf("buyer view = %+v", resp.Data)
	}
	if containsFullIMEI(rec.Body.String()) {
		t.Fatal("the device check shows the full IMEI")
	}

	assertHandlerStatus(t, get(seller.ID, db.RoleSeller), http.StatusOK)
	assertHandlerStatus(t, get(stranger.ID, db.RoleBuyer), http.StatusNotFound)
	assertHandlerStatus(t, get(stranger.ID, db.RoleMediator), http.StatusNotFound)
	assertHandlerStatus(t, get(stranger.ID, db.RoleAdmin), http.StatusOK)

	rec = httptest.NewRecorder()
	handler.GetDeviceCheck(rec, httptest.NewRequest(http.MethodGet, "/api/orders/not-a-uuid/device-check", nil), buyer.ID, db.RoleBuyer)
	assertHandlerStatus(t, rec, http.StatusBadRequest)
}

func containsFullIMEI(body string) bool {
	return strings.Contains(body, "490154203237518")
}
