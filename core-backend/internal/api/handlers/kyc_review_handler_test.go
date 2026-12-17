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

func TestIdentityPhotosGoToThePrivateBucket(t *testing.T) {
	h := &MediaHandler{privateBucket: "private", publicBucket: "public"}
	target, err := h.uploadTarget(purposeIdentityDocument, "image/jpeg")
	if err != nil || target.bucket != "private" || target.public || target.folder != services.IdentityDocumentFolder {
		t.Fatalf("target = %+v, err = %v", target, err)
	}
	if _, err := h.uploadTarget(purposeIdentityDocument, "application/pdf"); err == nil {
		t.Error("a PDF was accepted as an ID photo")
	}
	if _, err := h.IdentityDocumentURL(httptest.NewRequest(http.MethodGet, "/", nil), uuid.New(), "dispute_evidence/x/y.mp4"); err == nil {
		t.Error("signed a link for a key outside the identity folder")
	}
}

func TestKYCReviewListLinksPhotosAndDecisionsNeedAReason(t *testing.T) {
	ctx := context.Background()
	auth := services.NewAuthService()
	user, err := auth.SignUp(ctx, services.SignUpInput{Email: "manual@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	kyc := services.NewKYCService(auth, nil)
	var signedFor []string
	handler := NewKYCHandler(kyc).WithDocumentLinks(func(_ *http.Request, owner uuid.UUID, key string) (string, error) {
		if owner != user.ID {
			t.Errorf("signed a link for %s, want the photo owner", owner)
		}
		signedFor = append(signedFor, key)
		return "https://storage.test/signed/" + key, nil
	})

	folder := services.IdentityDocumentFolder + "/" + user.ID.String() + "/"
	doc, selfie := folder+uuid.NewString()+".jpg", folder+uuid.NewString()+".jpg"
	body := `{"idType":"DRIVERS_LICENSE","idNumber":"ABC123456","documentUrl":"` + doc + `","selfieUrl":"` + selfie + `"}`
	recorder := httptest.NewRecorder()
	handler.SubmitKYC(recorder, httptest.NewRequest(http.MethodPost, "/api/kyc/submit", strings.NewReader(body)), user.ID)
	assertHandlerStatus(t, recorder, http.StatusCreated)

	// Someone else's photo is refused.
	other := strings.Replace(body, user.ID.String(), uuid.NewString(), 1)
	recorder = httptest.NewRecorder()
	handler.SubmitKYC(recorder, httptest.NewRequest(http.MethodPost, "/api/kyc/submit", strings.NewReader(other)), user.ID)
	assertHandlerStatus(t, recorder, http.StatusForbidden)

	recorder = httptest.NewRecorder()
	handler.ListPending(recorder, httptest.NewRequest(http.MethodGet, "/api/admin/kyc/pending", nil))
	assertHandlerStatus(t, recorder, http.StatusOK)
	var listed struct {
		Data []map[string]any `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &listed); err != nil || len(listed.Data) != 1 {
		t.Fatalf("list = %s (%v)", recorder.Body.String(), err)
	}
	review := listed.Data[0]
	if review["documentUrl"] != "https://storage.test/signed/"+doc || review["selfieUrl"] != "https://storage.test/signed/"+selfie {
		t.Errorf("photo links = %v / %v", review["documentUrl"], review["selfieUrl"])
	}
	if _, leaked := review["documentKey"]; leaked {
		t.Error("the raw storage key is in the response")
	}
	if review["idType"] != "Driver's licence" || review["idNumberLast4"] != "3456" || review["source"] != "manual_upload" {
		t.Errorf("review = %v", review)
	}

	id := review["id"].(string)
	recorder = httptest.NewRecorder()
	handler.AdminReview(recorder, httptest.NewRequest(http.MethodPost, "/api/admin/kyc/"+id+"/review", strings.NewReader(`{"approve":false}`)), uuid.New())
	assertHandlerStatus(t, recorder, http.StatusBadRequest)

	// Approving needs the legal name read off the ID: blank or spaces only is refused.
	for _, blank := range []string{`{"approve":true}`, `{"approve":true,"legalName":"   "}`} {
		recorder = httptest.NewRecorder()
		handler.AdminReview(recorder, httptest.NewRequest(http.MethodPost, "/api/admin/kyc/"+id+"/review", strings.NewReader(blank)), uuid.New())
		assertHandlerStatus(t, recorder, http.StatusBadRequest)
		if !strings.Contains(recorder.Body.String(), "legal name") || user.KYCStatus == db.KYCApproved {
			t.Fatalf("%s: approved without a legal name or wrong error: %s", blank, recorder.Body.String())
		}
	}

	recorder = httptest.NewRecorder()
	handler.AdminReview(recorder, httptest.NewRequest(http.MethodPost, "/api/admin/kyc/"+id+"/review",
		strings.NewReader(`{"approve":true,"legalName":"Ada Chioma Obi"}`)), uuid.New())
	assertHandlerStatus(t, recorder, http.StatusOK)
	if user.KYCStatus != db.KYCApproved || user.LegalName != "Ada Chioma Obi" {
		t.Errorf("after approval: status %q, legal name %q", user.KYCStatus, user.LegalName)
	}

	recorder = httptest.NewRecorder()
	handler.SubmitKYC(recorder, httptest.NewRequest(http.MethodPost, "/api/kyc/submit", strings.NewReader(body)), user.ID)
	assertHandlerStatus(t, recorder, http.StatusConflict)
}
