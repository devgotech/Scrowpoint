package handlers

import (
	"bytes"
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

func testImeiKey(owner uuid.UUID) string {
	return services.ImeiPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
}

func TestUploadTargetForImeiPhoto(t *testing.T) {
	handler := &MediaHandler{privateBucket: "private-media", publicBucket: "public-media", photoLimitMB: 3}
	target, err := handler.uploadTarget(purposeImeiPhoto, "image/jpeg")
	if err != nil {
		t.Fatalf("uploadTarget: %v", err)
	}
	if target.folder != services.ImeiPhotoFolder || target.bucket != "private-media" || target.public || !target.checkPhoto || target.maxBytes != 3*1024*1024 {
		t.Fatalf("unexpected target: %+v", target)
	}
	for _, contentType := range []string{"image/png", "image/heic", "image/webp", "video/mp4"} {
		if _, err := handler.uploadTarget(purposeImeiPhoto, contentType); err == nil {
			t.Errorf("IMEI photo accepted %s", contentType)
		}
	}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	// Other private links never sign an IMEI photo, and the IMEI link signs
	// nothing else.
	if _, err := handler.PrivateEvidenceDownloadURL(r, testImeiKey(uuid.New())); err == nil {
		t.Error("the evidence route presigned an IMEI photo")
	}
	if _, err := handler.ChatPhotoURL(r, testImeiKey(uuid.New())); err == nil {
		t.Error("the chat route presigned an IMEI photo")
	}
	for _, key := range []string{
		services.ChatPhotoFolder + "/" + uuid.NewString() + "/" + uuid.NewString() + ".jpg",
		"listing_photos/" + uuid.NewString() + "/" + uuid.NewString() + ".jpg",
		"imei_photo/../" + uuid.NewString() + ".jpg",
	} {
		if _, err := handler.ImeiPhotoURL(r, key); err == nil {
			t.Errorf("the IMEI route presigned %s", key)
		}
	}
}

// The IMEI photo upload is checked like a listing photo and stays private:
// no public address comes back.
func TestCompleteImeiPhotoUploadIsPrivateAndChecked(t *testing.T) {
	bucket := &fakeBucket{objects: map[string][]byte{}, types: map[string]string{}}
	server := httptest.NewServer(bucket)
	defer server.Close()
	t.Setenv("AWS_ACCESS_KEY_ID", "test")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test")
	handler := &MediaHandler{
		privateBucket: "private-media", publicBucket: "public-media", publicBaseURL: "https://media.example.test",
		region: "auto", endpoint: server.URL, photoLimitMB: 3,
	}
	userID := uuid.New()
	complete := func(key string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{"key": key, "fileType": "image/jpeg", "purpose": purposeImeiPhoto})
		rec := httptest.NewRecorder()
		handler.CompleteUpload(rec, httptest.NewRequest(http.MethodPost, "/api/media/complete", bytes.NewReader(body)), userID)
		return rec
	}
	store := func(owner uuid.UUID, data []byte) string {
		key := testImeiKey(owner)
		bucket.objects["/private-media/"+key] = data
		bucket.types["/private-media/"+key] = "image/jpeg"
		return key
	}

	clean := store(userID, testJPEG(t, 800, 600))
	rec := complete(clean)
	if rec.Code != http.StatusOK {
		t.Fatalf("clean photo: %d %s", rec.Code, rec.Body.String())
	}
	if body := rec.Body.String(); strings.Contains(body, "fileUrl") || !strings.Contains(body, `"private":true`) {
		t.Fatalf("clean photo response has a public link or isn't private: %s", body)
	}
	exif := store(userID, withEXIF(testJPEG(t, 800, 600)))
	if rec := complete(exif); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("photo with EXIF: %d %s", rec.Code, rec.Body.String())
	}
	if _, still := bucket.objects["/private-media/"+exif]; still {
		t.Error("photo with EXIF was left in storage")
	}
	if rec := complete(store(uuid.New(), testJPEG(t, 800, 600))); rec.Code != http.StatusForbidden {
		t.Errorf("another user's key: status %d, want 403", rec.Code)
	}
}

func TestImeiPhotoRoutes(t *testing.T) {
	t.Setenv("AWS_ACCESS_KEY_ID", "test")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test")
	t.Setenv("AWS_EC2_METADATA_DISABLED", "true")
	ctx := context.Background()
	auth := services.NewAuthService()
	signUp := func(email string) *db.User {
		u, err := auth.SignUp(ctx, services.SignUpInput{Email: email, Password: "test-pass-123", Name: "Imei Photo"})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	seller, buyer, stranger := signUp("ip-seller@example.com"), signUp("ip-buyer@example.com"), signUp("ip-stranger@example.com")
	media := &MediaHandler{privateBucket: "private-media", region: "auto", endpoint: "https://storage.example.test"}
	listings := services.NewListingService(auth)
	lh := NewListingHandler(listings)
	lh.SetMedia(media)

	// The seller adds the photo to their draft.
	put := func(key string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		lh.HandleDraftImeiPhoto(rec, httptest.NewRequest(http.MethodPut, "/api/listings/draft/imei-photo", strings.NewReader(`{"key":"`+key+`"}`)), seller.ID)
		return rec
	}
	if rec := put(testImeiKey(stranger.ID)); rec.Code != http.StatusBadRequest {
		t.Fatalf("someone else's key: %d", rec.Code)
	}
	key := testImeiKey(seller.ID)
	if rec := put(key); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"hasImeiPhoto":true`) {
		t.Fatalf("put: %d %s", rec.Code, rec.Body.String())
	}
	rec := httptest.NewRecorder()
	lh.HandleDraft(rec, httptest.NewRequest(http.MethodGet, "/api/listings/draft", nil), seller.ID)
	var draft struct {
		Data struct {
			ID           uuid.UUID `json:"id"`
			HasImeiPhoto bool      `json:"hasImeiPhoto"`
			ImeiPhotoURL string    `json:"imeiPhotoUrl"`
			Status       string    `json:"status"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &draft); err != nil {
		t.Fatal(err)
	}
	if !draft.Data.HasImeiPhoto || !strings.Contains(draft.Data.ImeiPhotoURL, key) || draft.Data.Status != string(db.ListingDraft) {
		t.Fatalf("draft = %+v", draft.Data)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Error("the draft with its private link may be cached")
	}

	getListing := func(user uuid.UUID) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		lh.GetListingImeiPhoto(rec, httptest.NewRequest(http.MethodGet, "/api/listings/"+draft.Data.ID.String()+"/imei-photo", nil), user)
		return rec
	}
	if rec := getListing(seller.ID); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"viewer":"seller"`) {
		t.Fatalf("seller: %d %s", rec.Code, rec.Body.String())
	}
	for _, user := range []uuid.UUID{buyer.ID, stranger.ID, uuid.Nil} {
		if rec := getListing(user); rec.Code != http.StatusNotFound {
			t.Errorf("%s on the listing route: %d", user, rec.Code)
		}
	}

	// Put the draft on sale (as publishing would) and order it.
	stored, err := listings.GetOrCreateDraft(ctx, seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	listings.Mu.Lock()
	stored.Status, stored.Price, stored.Currency, stored.Brand, stored.Model = db.ListingLive, 1000, "NGN", "Apple", "iPhone 13"
	stored.IMEI, stored.IMEILast4 = "490154203237518", "7518"
	delete(listings.DraftsBySeller, seller.ID)
	listings.Mu.Unlock()

	rec = httptest.NewRecorder()
	lh.HandleSingleListing(rec, httptest.NewRequest(http.MethodGet, "/api/listings/"+stored.ID.String(), nil), uuid.Nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("public listing: %d", rec.Code)
	}
	if body := rec.Body.String(); strings.Contains(body, services.ImeiPhotoFolder) || strings.Contains(strings.ToLower(body), "imeiphoto") {
		t.Fatalf("the public listing carries the IMEI photo: %s", body)
	}

	orders := services.NewOrderService(listings, auth)
	order, err := orders.CreateOrder(ctx, buyer.ID, services.CreateOrderInput{ListingID: stored.ID, DeliveryAddress: shipToForTest()})
	if err != nil {
		t.Fatal(err)
	}
	escrow := services.NewEscrowService(orders, auth)
	dh := NewDisputeHandler(services.NewDisputeService(orders, escrow, auth))
	dh.SetMedia(media)
	getOrder := func(user uuid.UUID, role db.UserRole) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		dh.GetOrderImeiPhoto(rec, httptest.NewRequest(http.MethodGet, "/api/orders/"+order.ID.String()+"/imei-photo", nil), user, role)
		return rec
	}
	if rec := getOrder(buyer.ID, db.RoleBuyer); rec.Code != http.StatusForbidden || strings.Contains(rec.Body.String(), key) {
		t.Fatalf("buyer before paying: %d %s", rec.Code, rec.Body.String())
	}
	if rec := getOrder(seller.ID, db.RoleSeller); rec.Code != http.StatusOK {
		t.Fatalf("seller: %d %s", rec.Code, rec.Body.String())
	}
	if _, err := escrow.FundEscrow(ctx, order.ID, buyer.ID, db.PaymentMethodCard, "ref-ip"); err != nil {
		t.Fatal(err)
	}
	rec = getOrder(buyer.ID, db.RoleBuyer)
	var link struct {
		Data struct {
			URL       string `json:"url"`
			ExpiresIn int    `json:"expiresIn"`
			Viewer    string `json:"viewer"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &link); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("buyer after paying: %d %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(link.Data.URL, key) || !strings.Contains(link.Data.URL, "X-Amz-Expires=300") || link.Data.ExpiresIn != 300 || link.Data.Viewer != "buyer" {
		t.Fatalf("buyer link = %+v", link.Data)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Error("the private link may be cached")
	}
	for name, ask := range map[string]struct {
		id   uuid.UUID
		role db.UserRole
	}{
		"stranger":              {stranger.ID, db.RoleBuyer},
		"mediator with no case": {stranger.ID, db.RoleMediator},
		"support":               {stranger.ID, db.RoleSupport},
	} {
		if rec := getOrder(ask.id, ask.role); rec.Code != http.StatusNotFound {
			t.Errorf("%s: %d", name, rec.Code)
		}
	}
	if rec := getOrder(stranger.ID, db.RoleAdmin); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"viewer":"staff"`) {
		t.Errorf("admin: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	dh.GetOrderImeiPhoto(rec, httptest.NewRequest(http.MethodGet, "/api/orders/not-a-uuid/imei-photo", nil), buyer.ID, db.RoleBuyer)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("bad id: %d", rec.Code)
	}
}
