package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestUploadTargetForChatPhoto(t *testing.T) {
	handler := &MediaHandler{privateBucket: "private-media", publicBucket: "public-media", photoLimitMB: 3}
	target, err := handler.uploadTarget(purposeChatPhoto, "image/jpeg")
	if err != nil {
		t.Fatalf("uploadTarget: %v", err)
	}
	if target.folder != services.ChatPhotoFolder || target.bucket != "private-media" || target.public || !target.checkPhoto || target.maxBytes != 3*1024*1024 {
		t.Fatalf("unexpected target: %+v", target)
	}
	for _, contentType := range []string{"image/png", "image/svg+xml", "image/gif", "video/mp4"} {
		if _, err := handler.uploadTarget(purposeChatPhoto, contentType); err == nil {
			t.Errorf("chat photo accepted %s", contentType)
		}
	}
	// Chat photos can't be presigned through the evidence route.
	if _, err := handler.PrivateEvidenceDownloadURL(httptest.NewRequest(http.MethodGet, "/", nil),
		services.ChatPhotoFolder+"/"+uuid.NewString()+"/"+uuid.NewString()+".jpg"); err == nil {
		t.Error("the evidence route presigned a chat photo")
	}
}

func TestChatPhotoLinksDropOutsideImages(t *testing.T) {
	media := &MediaHandler{publicBaseURL: "https://media.example.com"}
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	key := services.ChatPhotoFolder + "/" + uuid.NewString() + "/" + uuid.NewString() + ".jpg"
	msgs := []db.OrderChatMessage{
		{Text: "plain"},
		// Old message on our own public storage: still shown.
		{AttachmentURL: "https://media.example.com/listing_photo/a/b.jpg", AttachmentCaption: "ours"},
		// Old messages pointing elsewhere: dropped with their caption.
		{AttachmentURL: "https://tracker.example.net/pixel.gif", AttachmentCaption: "pixel"},
		{AttachmentURL: "https://media.example.com.evil.net/x.jpg"},
		{AttachmentURL: "https://media.example.com/../x.jpg"},
		{AttachmentURL: "https://media.example.com/x.jpg?track=1"},
		// New message with a key: storage isn't configured here, so no
		// link, but never a stored URL.
		{AttachmentKey: key, AttachmentURL: "https://tracker.example.net/sneaky.gif"},
	}
	got := withChatPhotoLinks(media, r, msgs)
	want := []string{"", "https://media.example.com/listing_photo/a/b.jpg", "", "", "", "", ""}
	for i := range got {
		if got[i].AttachmentURL != want[i] {
			t.Errorf("message %d URL = %q, want %q", i, got[i].AttachmentURL, want[i])
		}
	}
	if got[2].AttachmentCaption != "" || got[1].AttachmentCaption != "ours" {
		t.Errorf("captions = %q, %q", got[1].AttachmentCaption, got[2].AttachmentCaption)
	}
	if got[6].AttachmentKey != key {
		t.Error("the key was lost")
	}
	// Without a CDN base URL, no stored link is trusted.
	if out := withChatPhotoLinks(nil, r, []db.OrderChatMessage{{AttachmentURL: "https://media.example.com/a.jpg"}}); out[0].AttachmentURL != "" {
		t.Error("a stored link was shown with no storage configured")
	}
}

func TestMediatorViewMarksBrokenEvidenceUnavailable(t *testing.T) {
	ctx := context.Background()
	auth := services.NewAuthService()
	admin, err := auth.SignUp(ctx, services.SignUpInput{Email: "evidence-admin@example.com", Password: "test-pass-123", Name: "Admin"})
	if err != nil {
		t.Fatal(err)
	}
	admin.Role = db.RoleAdmin
	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	disputes := services.NewDisputeService(orders, escrow, auth)
	disputeID := uuid.New()
	good := "dispute_evidence/" + uuid.NewString() + "/" + uuid.NewString() + ".mp4"
	disputes.DisputesByID[disputeID] = &db.Dispute{ID: disputeID, OrderID: uuid.New(), Status: db.DisputeStatusAdminMediation}
	disputes.EvidenceByDsp[disputeID] = []db.DisputeEvidence{
		{ID: uuid.New(), DisputeID: disputeID, EvidenceType: db.EvidenceTypePhoto, MediaURL: "https://elsewhere.example/photo.jpg"},
		{ID: uuid.New(), DisputeID: disputeID, EvidenceType: db.EvidenceTypeVideo, MediaURL: good},
	}

	// Storage isn't configured: the valid key fails for that reason, the
	// outside link because it isn't ours. Both are marked; the case loads.
	handler := NewAdminHandler(disputes, nil, &MediaHandler{})
	recorder := httptest.NewRecorder()
	handler.GetDisputeEvidence(recorder, httptest.NewRequest(http.MethodGet, "/api/admin/disputes/"+disputeID.String()+"/evidence", nil), admin.ID, db.RoleAdmin)
	assertHandlerStatus(t, recorder, http.StatusOK)
	var body struct {
		Data struct {
			Evidence []struct {
				MediaURL          string `json:"mediaUrl"`
				DownloadURL       string `json:"downloadUrl"`
				Unavailable       bool   `json:"unavailable"`
				UnavailableReason string `json:"unavailableReason"`
			} `json:"evidence"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Data.Evidence) != 2 {
		t.Fatalf("evidence = %+v, want both items", body.Data.Evidence)
	}
	outside, stored := body.Data.Evidence[0], body.Data.Evidence[1]
	if !outside.Unavailable || outside.DownloadURL != "" || outside.UnavailableReason != "This file isn't in Scrowpoint's storage, so it can't be opened." {
		t.Errorf("outside link = %+v, want unavailable", outside)
	}
	if !stored.Unavailable || stored.UnavailableReason != "This file couldn't be opened right now. Try again shortly." {
		t.Errorf("storage down = %+v, want unavailable for now", stored)
	}
}
