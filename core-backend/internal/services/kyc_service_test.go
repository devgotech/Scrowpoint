package services

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func kycTestFixture(t *testing.T) (*KYCService, *AuthService, *db.User) {
	t.Helper()
	auth := NewAuthService()
	user, err := auth.SignUp(context.Background(), SignUpInput{
		Email: "kyc@example.com", Password: "test-pass-123", Name: "KYC User",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	return NewKYCService(auth, NewSmileIDClient("partner", "api-key")), auth, user
}

func TestSubmitKYCDoesNotTrustClientProviderReferences(t *testing.T) {
	service, _, user := kycTestFixture(t)
	if _, err := service.SubmitKYC(context.Background(), user.ID, KYCSubmitInput{
		ProviderRef: "approved",
	}); err == nil {
		t.Fatal("SubmitKYC accepted a client-supplied Smile ID result")
	}
	verification, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC manual review returned error: %v", err)
	}
	if verification.Status != db.KYCManualReviewRequired || user.KYCStatus != db.KYCManualReviewRequired {
		t.Fatalf("manual evidence status = %q/%q, want manual review", verification.Status, user.KYCStatus)
	}
	if strings.Contains(string(verification.Metadata), "A12345678") {
		t.Fatal("manual KYC metadata persisted a raw identity number")
	}
	if !strings.Contains(string(verification.Metadata), `"idNumberLast4":"5678"`) {
		t.Errorf("metadata = %s, want the last 4 digits of the ID number", verification.Metadata)
	}
}

// manualKYCInput is a valid manual check: a passport and two photos the user
// uploaded to their own identity folder.
func manualKYCInput(userID uuid.UUID) KYCSubmitInput {
	folder := IdentityDocumentFolder + "/" + userID.String() + "/"
	return KYCSubmitInput{
		IDType:      "passport",
		IDNumber:    "a1234 5678",
		DocumentURL: folder + uuid.NewString() + ".jpg",
		SelfieURL:   folder + uuid.NewString() + ".png",
	}
}

func TestSubmitKYCValidatesTheManualCheck(t *testing.T) {
	service, _, user := kycTestFixture(t)
	other := uuid.New()
	cases := map[string]func(*KYCSubmitInput){
		"unknown ID type": func(in *KYCSubmitInput) { in.IDType = "library_card" },
		"short ID number": func(in *KYCSubmitInput) { in.IDNumber = "123" },
		"no selfie":       func(in *KYCSubmitInput) { in.SelfieURL = "" },
		"no document":     func(in *KYCSubmitInput) { in.DocumentURL = "" },
		"someone's photo": func(in *KYCSubmitInput) {
			in.SelfieURL = IdentityDocumentFolder + "/" + other.String() + "/" + uuid.NewString() + ".jpg"
		},
		"wrong folder": func(in *KYCSubmitInput) {
			in.DocumentURL = "listing_photos/" + user.ID.String() + "/" + uuid.NewString() + ".jpg"
		},
		"path tricks": func(in *KYCSubmitInput) {
			in.DocumentURL = IdentityDocumentFolder + "/" + user.ID.String() + "/../x.jpg"
		},
		"not an image name": func(in *KYCSubmitInput) {
			in.DocumentURL = IdentityDocumentFolder + "/" + user.ID.String() + "/" + uuid.NewString() + ".pdf"
		},
	}
	for name, mutate := range cases {
		in := manualKYCInput(user.ID)
		mutate(&in)
		if _, err := service.SubmitKYC(context.Background(), user.ID, in); err == nil {
			t.Errorf("%s: SubmitKYC accepted it", name)
		}
	}
	if len(service.Verifications[user.ID]) != 0 {
		t.Fatalf("rejected submissions were recorded: %d", len(service.Verifications[user.ID]))
	}

	user.KYCStatus = db.KYCApproved
	if _, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID)); err != ErrKYCAlreadyApproved {
		t.Fatalf("verified user resubmitting: err = %v, want ErrKYCAlreadyApproved", err)
	}
}

func TestSubmitKYCRequiresIdentityInputAndUnknownUser(t *testing.T) {
	service, _, _ := kycTestFixture(t)
	if _, err := service.SubmitKYC(context.Background(), uuid.New(), KYCSubmitInput{}); err == nil {
		t.Fatal("SubmitKYC accepted empty input for an unknown user")
	}
	if _, err := service.SubmitKYC(context.Background(), uuid.New(), manualKYCInput(uuid.New())); err == nil {
		t.Fatal("SubmitKYC accepted documents for an unknown user")
	}
}

func TestAdminReviewDecisionUpdatesVerificationAndUser(t *testing.T) {
	service, _, user := kycTestFixture(t)
	verification, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC returned error: %v", err)
	}

	pending := service.ListPendingReviews(context.Background())
	if len(pending) != 1 || pending[0].ID != verification.ID || pending[0].Email != user.Email {
		t.Fatalf("ListPendingReviews = %+v, want the one submission", pending)
	}
	if _, err := service.AdminReviewDecision(context.Background(), uuid.New(), uuid.New(), true, "", "Ada Obi"); err == nil {
		t.Fatal("an unknown verification ID was resolved to some other submission")
	}
	if user.KYCStatus == db.KYCApproved {
		t.Fatal("an unknown verification ID approved the latest submission")
	}

	reviewed, err := service.AdminReviewDecision(context.Background(), uuid.New(), verification.ID, false, "Document is unreadable", "")
	if err != nil {
		t.Fatalf("AdminReviewDecision returned error: %v", err)
	}
	if reviewed.Status != db.KYCRejected || reviewed.RejectionReason != "Document is unreadable" || user.KYCStatus != db.KYCRejected {
		t.Errorf("rejection was not propagated: verification=%+v userStatus=%q", reviewed, user.KYCStatus)
	}

	approved, err := service.AdminReviewDecision(context.Background(), uuid.New(), verification.ID, true, "", "Ada Obi")
	if err != nil {
		t.Fatalf("AdminReviewDecision approval returned error: %v", err)
	}
	if approved.Status != db.KYCApproved || approved.RejectionReason != "" || user.KYCStatus != db.KYCApproved {
		t.Errorf("approval was not propagated: verification=%+v userStatus=%q", approved, user.KYCStatus)
	}

	status, err := service.GetStatus(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("GetStatus returned error: %v", err)
	}
	history, err := service.GetHistory(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("GetHistory returned error: %v", err)
	}
	if status.Status != db.KYCApproved || len(history) != 1 {
		t.Errorf("unexpected status/history: status=%+v history=%+v", status, history)
	}
}

func TestSmileIDSessionAndSignedWebhook(t *testing.T) {
	auth := NewAuthService()
	user, err := auth.SignUp(context.Background(), SignUpInput{
		Email: "smile@example.com", Password: "test-pass-123", Name: "Smile User",
	})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	t.Setenv("SMILE_ID_SANDBOX_OUTCOME", "clear")
	var requested, partnerParams, payload map[string]string
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v3/services/supported_documents" {
			if r.URL.Query().Get("country_code") != "NG" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_, _ = w.Write([]byte(`{"valid_documents":[{"country":{"code":"NG"},"id_types":[` +
				`{"code":"PASSPORT"},{"code":"REGISTRATION_CERTIFICATE"},{"code":"VOTER_ID"},{"code":"TRAVEL_DOC"}]}]}`))
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != "/v3/token" {
			t.Errorf("unexpected Smile ID request %s %s", r.Method, r.URL.Path)
		}
		if ua := r.Header.Get("User-Agent"); strings.HasPrefix(ua, "Go-http-client") {
			t.Errorf("generic user agent %q is blocked by Smile ID's Cloudflare", ua)
		}
		if r.Header.Get("smileid-partner-id") != "12345" || r.Header.Get("smileid-api-key") != "sandbox-api-key" {
			t.Errorf("v3 token request missing partner ID / API key headers")
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("v3 token request must be multipart: %v", err)
		}
		requested = map[string]string{"product": r.FormValue("product"), "user_id": r.FormValue("user_id")}
		_ = json.Unmarshal([]byte(r.FormValue("partner_params")), &partnerParams)
		_ = json.Unmarshal([]byte(r.FormValue("payload")), &payload)
		if requested["product"] != "document_verification" || requested["user_id"] != user.ID.String() {
			t.Errorf("unexpected Smile ID token fields: %v", requested)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"token":"sdk-session-token"}`))
	}))
	defer provider.Close()

	client := NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
		Environment: "sandbox",
		APIBaseURL:  provider.URL,
		HTTPClient:  provider.Client(),
	})
	service := NewKYCService(auth, client)
	session, err := service.StartSmileIDSession(
		context.Background(),
		user.ID,
		"https://public.example/api/kyc/smile/webhook",
		"https://staging.scrowpoint.com",
		"",
	)
	if err != nil {
		t.Fatalf("StartSmileIDSession: %v", err)
	}
	if session.Token != "sdk-session-token" || session.Environment != "sandbox" || session.PartnerID != "12345" {
		t.Fatalf("unexpected Smile ID session: %+v", session)
	}
	if partnerParams["job_id"] != session.SessionID || partnerParams["internal_reference"] != session.SessionID ||
		payload["callback_url"] != session.CallbackURL || session.UserID != requested["user_id"] {
		t.Fatalf("Smile ID session correlation fields are incorrect: params=%v payload=%v", partnerParams, payload)
	}
	// Only a person's ID documents are offered: company certificates and
	// travel documents are dropped.
	if strings.Join(session.IDTypes, ",") != "PASSPORT,VOTER_ID" {
		t.Fatalf("session ID types = %v", session.IDTypes)
	}
	// The sandbox only accepts its own test identities, so one is sent.
	if payload["last_name"] != "Clearwater" || payload["given_names"] != "Amina Fatou" || payload["email"] != "amina.clearwater@example.com" {
		t.Fatalf("sandbox token should bind the test identity: %v", payload)
	}
	if string(service.Verifications[user.ID][0].Metadata) != `{"provider":"SmileID","product":"document_verification"}` {
		t.Fatalf("metadata = %s", service.Verifications[user.ID][0].Metadata)
	}

	webhook := []byte(fmt.Sprintf(
		`{"product":"document_verification","status":"clear","partner_params":{"internal_reference":%q},"id_fields":{"full_name":"Smile User"}}`,
		session.SessionID,
	))
	timestamp := freshTimestamp()
	mac := hmac.New(sha256.New, []byte("sandbox-api-key"))
	_, _ = mac.Write([]byte(timestamp + "12345" + "sid_request"))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if err := service.HandleSmileIDWebhook(timestamp, signature, webhook); err != nil {
		t.Fatalf("HandleSmileIDWebhook: %v", err)
	}
	status, err := service.GetStatus(context.Background(), user.ID)
	if err != nil || status.Status != db.KYCApproved {
		t.Fatalf("Smile ID webhook status = %+v, error %v", status, err)
	}
	if err := service.HandleSmileIDWebhook(timestamp, "invalid", webhook); err == nil {
		t.Fatal("HandleSmileIDWebhook accepted an invalid signature")
	}

	// An approved user can't start a new session (it would reset them to pending).
	if _, err := service.StartSmileIDSession(context.Background(), user.ID,
		"https://public.example/api/kyc/smile/webhook", "https://staging.scrowpoint.com", ""); err != ErrKYCAlreadyApproved {
		t.Fatalf("StartSmileIDSession for approved user = %v, want ErrKYCAlreadyApproved", err)
	}
	if got, _ := auth.GetUserByID(context.Background(), user.ID); got.KYCStatus != db.KYCApproved {
		t.Fatalf("approved user's status changed to %q", got.KYCStatus)
	}
}

func TestSmileIDWebhookSignatureInBody(t *testing.T) {
	auth := NewAuthService()
	user, _ := auth.SignUp(context.Background(), SignUpInput{Email: "body@example.com", Password: "test-pass-123", Name: "Body"})
	service := NewKYCService(auth, NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{Environment: "sandbox"}))
	sessionID := uuid.New()
	service.Verifications[user.ID] = []*db.UserVerification{{ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID.String(), Status: db.KYCPending}}
	service.activeJobMap[sessionID.String()] = user.ID

	timestamp := freshTimestamp()
	mac := hmac.New(sha256.New, []byte("sandbox-api-key"))
	_, _ = mac.Write([]byte(timestamp + "12345" + "sid_request"))
	signature := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	body := func(sig string) []byte {
		return []byte(fmt.Sprintf(
			`{"product":"biometric_kyc","status":"block","message":"Face mismatch","timestamp":%q,"signature":%q,"partner_params":{"internal_reference":%q}}`,
			timestamp, sig, sessionID.String()))
	}

	if err := service.HandleSmileIDWebhook("", "", body("forged")); err == nil {
		t.Fatal("accepted a forged in-body signature")
	}
	if err := service.HandleSmileIDWebhook("", "", body(signature)); err != nil {
		t.Fatalf("in-body signature rejected: %v", err)
	}
	status, _ := service.GetStatus(context.Background(), user.ID)
	if status.Status != db.KYCRejected || status.RejectionReason != "Face mismatch" {
		t.Fatalf("unexpected status after webhook: %+v", status)
	}
}

func TestKYCStageDistinguishesNotStartedFromAwaitingResult(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "stage@example.com", Password: "test-pass-123", Name: "Stage"})
	service := NewKYCService(auth, NewSmileIDClient("12345", "key", SmileIDClientConfig{Environment: "sandbox"}))

	stage := func() string {
		t.Helper()
		status, err := service.GetStatus(ctx, user.ID)
		if err != nil {
			t.Fatal(err)
		}
		return status.Stage
	}

	// A brand-new account is "pending" but has never started.
	if got := stage(); got != KYCStageNotStarted {
		t.Fatalf("new account stage = %q, want not_started", got)
	}

	// A Smile ID session opened but not finished still counts as not started.
	sessionID := uuid.NewString()
	service.Verifications[user.ID] = []*db.UserVerification{{
		ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID, Status: db.KYCPending,
		Metadata: []byte(`{"provider":"SmileID","product":"biometric_kyc"}`),
	}}
	service.activeJobMap[sessionID] = user.ID
	if got := stage(); got != KYCStageNotStarted {
		t.Fatalf("abandoned session stage = %q, want not_started", got)
	}

	if err := service.MarkSmileIDCaptureSubmitted(ctx, user.ID, "not-a-session", ""); err != ErrKYCSessionNotFound {
		t.Fatalf("unknown session = %v, want ErrKYCSessionNotFound", err)
	}
	if err := service.MarkSmileIDCaptureSubmitted(ctx, uuid.New(), sessionID, ""); err != ErrKYCSessionNotFound {
		t.Fatalf("another user's session = %v, want ErrKYCSessionNotFound", err)
	}
	if err := service.MarkSmileIDCaptureSubmitted(ctx, user.ID, sessionID, "job_abc"); err != nil {
		t.Fatal(err)
	}
	if got := stage(); got != KYCStageAwaitingResult {
		t.Fatalf("submitted capture stage = %q, want awaiting_result", got)
	}
	if !strings.Contains(string(service.Verifications[user.ID][0].Metadata), `"provider":"SmileID"`) {
		t.Fatal("existing verification metadata was lost")
	}
}

func TestSmileIDLegacyResultCallbacks(t *testing.T) {
	ctx := context.Background()
	sign := func(timestamp string) string {
		mac := hmac.New(sha256.New, []byte("sandbox-api-key"))
		_, _ = mac.Write([]byte(timestamp + "12345" + "sid_request"))
		return base64.StdEncoding.EncodeToString(mac.Sum(nil))
	}
	setup := func(t *testing.T) (*KYCService, *AuthService, uuid.UUID, string) {
		t.Helper()
		auth := NewAuthService()
		user, _ := auth.SignUp(ctx, SignUpInput{Email: uuid.NewString() + "@example.com", Password: "test-pass-123", Name: "Legacy"})
		service := NewKYCService(auth, NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{Environment: "sandbox"}))
		sessionID := uuid.NewString()
		service.Verifications[user.ID] = []*db.UserVerification{{ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID, Status: db.KYCPending}}
		service.activeJobMap[sessionID] = user.ID
		return service, auth, user.ID, sessionID
	}
	// Shape of a real legacy callback (fields as logged from the sandbox run).
	callback := func(code, text, jobID, userID string) []byte {
		ts := freshTimestamp()
		return []byte(fmt.Sprintf(`{"ResultCode":%q,"ResultText":%q,"SmileJobID":"0000012345",`+
			`"PartnerParams":{"job_id":%q,"user_id":%q,"job_type":1,"internal_reference":%q},`+
			`"ImageLinks":{},"KYCReceipt":"r","timestamp":%q,"signature":%q}`,
			code, text, jobID, userID, jobID, ts, sign(ts)))
	}

	cases := []struct {
		code string
		want db.KYCStatus
	}{
		{"0810", db.KYCApproved},
		{"1210", db.KYCApproved},
		{"0812", db.KYCManualReviewRequired},
		{"1015", db.KYCManualReviewRequired},
		{"0811", db.KYCRejected},
		{"1013", db.KYCRejected},
	}
	for _, c := range cases {
		service, auth, userID, sessionID := setup(t)
		if err := service.HandleSmileIDWebhook("", "", callback(c.code, "text", sessionID, userID.String())); err != nil {
			t.Fatalf("%s: %v", c.code, err)
		}
		user, _ := auth.GetUserByID(ctx, userID)
		if user.KYCStatus != c.want {
			t.Errorf("%s: status %q, want %q", c.code, user.KYCStatus, c.want)
		}
	}

	// An ID-information callback after approval must not change anything.
	service, auth, userID, sessionID := setup(t)
	if err := service.HandleSmileIDWebhook("", "", callback("0810", "Enroll User", sessionID, userID.String())); err != nil {
		t.Fatal(err)
	}
	if err := service.HandleSmileIDWebhook("", "", callback("1012", "Valid ID", sessionID, userID.String())); err != ErrSmileIDResultIgnored {
		t.Fatalf("unknown code = %v, want ErrSmileIDResultIgnored", err)
	}
	if user, _ := auth.GetUserByID(ctx, userID); user.KYCStatus != db.KYCApproved {
		t.Fatalf("status changed to %q by an ID-information callback", user.KYCStatus)
	}

	// A forged legacy callback is still rejected.
	forged := bytes.Replace(callback("0810", "Enroll User", sessionID, userID.String()), []byte(`"signature":"`), []byte(`"signature":"x`), 1)
	if err := service.HandleSmileIDWebhook("", "", forged); err == nil {
		t.Fatal("accepted a forged legacy callback")
	}
}

func TestReconcilePendingSmileIDJobs(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "reconcile@example.com", Password: "test-pass-123", Name: "Reconcile"})

	// Fake Smile ID job_status: results keyed by job ID.
	results := map[string]string{} // job_id -> JSON "result" value
	var lookups []string
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.URL.Path != "/v1/job_status" || body["user_id"] != user.ID.String() || body["signature"] == "" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		job, _ := body["job_id"].(string)
		lookups = append(lookups, job)
		result, ok := results[job]
		if !ok {
			_, _ = w.Write([]byte(`{"job_complete":false,"job_success":false,"result":"Job is not complete"}`))
			return
		}
		_, _ = fmt.Fprintf(w, `{"job_complete":true,"job_success":true,"result":%s}`, result)
	}))
	defer provider.Close()

	service := NewKYCService(auth, NewSmileIDClient("12345", "key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	}))
	record := func(submittedAgo time.Duration, submitted bool) string {
		id := uuid.NewString()
		metadata := `{"provider":"SmileID"}`
		if submitted {
			metadata = fmt.Sprintf(`{"provider":"SmileID","captureSubmittedAt":%q}`, time.Now().Add(-submittedAgo).UTC().Format(time.RFC3339))
		}
		service.Verifications[user.ID] = append(service.Verifications[user.ID], &db.UserVerification{
			ID: uuid.New(), UserID: user.ID, ProviderRef: id, Status: db.KYCPending, Metadata: []byte(metadata),
		})
		service.activeJobMap[id] = user.ID
		return id
	}

	tooRecent := record(30*time.Second, true)
	abandoned := record(10*time.Minute, false)
	tooOld := record(72*time.Hour, true)
	running := record(5*time.Minute, true)
	done := record(5*time.Minute, true)
	results[done] = `{"ResultCode":"0810","ResultText":"Enroll User"}`
	results[tooRecent] = `{"ResultCode":"0811","ResultText":"Failed"}`
	results[tooOld] = `{"ResultCode":"0811","ResultText":"Failed"}`

	if n := service.ReconcilePendingSmileIDJobs(ctx); n != 1 {
		t.Fatalf("updated %d verifications, want 1", n)
	}
	for _, skipped := range []string{tooRecent, abandoned, tooOld} {
		for _, looked := range lookups {
			if looked == skipped {
				t.Fatalf("looked up a job outside the reconcile window: %s", skipped)
			}
		}
	}
	if len(lookups) != 2 { // running + done
		t.Fatalf("lookups = %v, want the running and done jobs only", lookups)
	}
	if got, _ := auth.GetUserByID(ctx, user.ID); got.KYCStatus != db.KYCApproved {
		t.Fatalf("user status = %q, want approved", got.KYCStatus)
	}
	_ = running

	// Already-decided jobs aren't looked up again.
	lookups = nil
	service.ReconcilePendingSmileIDJobs(ctx)
	for _, looked := range lookups {
		if looked == done {
			t.Fatal("re-checked a job that already has a result")
		}
	}
}

func TestSandboxTestIdentityOnlyInSandbox(t *testing.T) {
	t.Setenv("SMILE_ID_SANDBOX_OUTCOME", "spoof")
	if identity, ok := sandboxTestIdentity("sandbox", ""); !ok || identity.lastName != "Masquero" {
		t.Fatalf("sandbox identity = %+v, %v", identity, ok)
	}
	// The tester's choice wins over the environment default.
	if identity, ok := sandboxTestIdentity("sandbox", "face_mismatch"); !ok || identity.lastName != "Twinley" {
		t.Fatalf("chosen identity = %+v, %v", identity, ok)
	}
	if _, ok := sandboxTestIdentity("production", "clear"); ok {
		t.Fatal("test identity bound in production")
	}
	// Unknown names fall back to the verified identity: the sandbox rejects
	// anyone who isn't a test identity.
	t.Setenv("SMILE_ID_SANDBOX_OUTCOME", "approve")
	if identity, ok := sandboxTestIdentity("sandbox", "nonsense"); !ok || identity.lastName != "Clearwater" {
		t.Fatalf("fallback identity = %+v, %v", identity, ok)
	}
	for _, key := range smileIDSandboxIdentityOrder {
		if _, ok := smileIDSandboxIdentities[key]; !ok {
			t.Fatalf("ordered identity %q is not defined", key)
		}
	}
	if len(smileIDSandboxIdentityOrder) != len(smileIDSandboxIdentities) {
		t.Fatal("every sandbox identity should be listed once")
	}
}

func TestSandboxOutcomesOnlyListedInSandbox(t *testing.T) {
	sandbox := NewKYCService(nil, NewSmileIDClient("1", "k", SmileIDClientConfig{Environment: "sandbox"}))
	if got := sandbox.sandboxOutcomes(); len(got) != len(smileIDSandboxIdentityOrder) || got[0].Key != "clear" {
		t.Fatalf("sandbox outcomes = %+v, want every test identity with clear first", got)
	}
	production := NewKYCService(nil, NewSmileIDClient("1", "k", SmileIDClientConfig{Environment: "production"}))
	if got := production.sandboxOutcomes(); got != nil {
		t.Fatalf("production outcomes = %+v, want none", got)
	}
}

func TestSmileIDV3Decisions(t *testing.T) {
	cases := []struct {
		status, reason string
		want           db.KYCStatus
		wantReason     bool
	}{
		{"clear", "", db.KYCApproved, false},
		{"block", "spoof_detected", db.KYCRejected, true},
		{"block", "identifier_not_found", db.KYCRejected, true},
		{"attention", "medium_risk", db.KYCManualReviewRequired, true},
		{"error", "service_unavailable", db.KYCManualReviewRequired, true},
	}
	for _, c := range cases {
		got, reason, known := smileIDV3Decision(c.status, "Verification failed", c.reason)
		if !known || got != c.want || (reason != "") != c.wantReason {
			t.Errorf("%s/%s = %q %q %v", c.status, c.reason, got, reason, known)
		}
	}
	if _, _, known := smileIDV3Decision("processing", "", ""); known {
		t.Error("processing treated as a decision")
	}
}

func TestReconcileUsesV3StatusForV3Jobs(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "v3status@example.com", Password: "test-pass-123", Name: "V3"})
	var statusCalls []string
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v3/token":
			_, _ = w.Write([]byte(`{"token":"status-token"}`))
		case strings.HasPrefix(r.URL.Path, "/v3/status/"):
			if r.Header.Get("smileid-token") != "status-token" || r.Header.Get("smileid-partner-id") != "12345" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			id := strings.TrimPrefix(r.URL.Path, "/v3/status/")
			statusCalls = append(statusCalls, id)
			if id == "job_running" {
				w.WriteHeader(http.StatusAccepted)
				_, _ = w.Write([]byte(`{"status":"processing"}`))
				return
			}
			_, _ = w.Write([]byte(`{"status":"block","message":"Verification failed","reason":"face_verification_failed"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer provider.Close()
	service := NewKYCService(auth, NewSmileIDClient("12345", "key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	}))
	submitted := time.Now().Add(-5 * time.Minute).UTC().Format(time.RFC3339)
	for _, job := range []string{"job_running", "job_done"} {
		sessionID := uuid.NewString()
		service.Verifications[user.ID] = append(service.Verifications[user.ID], &db.UserVerification{
			ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID, Status: db.KYCPending,
			Metadata: []byte(fmt.Sprintf(`{"captureSubmittedAt":%q,"smileJobId":%q}`, submitted, job)),
		})
		service.activeJobMap[sessionID] = user.ID
	}
	if n := service.ReconcilePendingSmileIDJobs(ctx); n != 1 {
		t.Fatalf("updated %d, want 1 (status calls %v)", n, statusCalls)
	}
	got, _ := auth.GetUserByID(ctx, user.ID)
	if got.KYCStatus != db.KYCRejected {
		t.Fatalf("status = %q, want rejected", got.KYCStatus)
	}
	if reason := service.Verifications[user.ID][1].RejectionReason; !strings.Contains(reason, "didn't match") {
		t.Fatalf("reason = %q", reason)
	}
}

// A list with no document we accept yields no types, so the page goes
// straight to manual upload.
func TestDocumentVerificationIDTypesDropsUnsupported(t *testing.T) {
	client := smileConfigClient(t, 200, `{"valid_documents":[{"country":{"code":"NG"},"id_types":[{"code":"REGISTRATION_CERTIFICATE"},{"code":"TRAVEL_DOC"}]}]}`)
	if types := client.DocumentVerificationIDTypes(context.Background(), "NG"); len(types) != 0 {
		t.Fatalf("expected no usable ID types, got %v", types)
	}
}

func smileConfigClient(t *testing.T, status int, body string) *SmileIDClient {
	t.Helper()
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(provider.Close)
	return NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	})
}

func TestAutoCheckStatusFollowsAccount(t *testing.T) {
	ctx := context.Background()
	client := smileConfigClient(t, 200, `{"valid_documents":[{"country":{"code":"NG"},"id_types":[{"code":"TRAVEL_DOC"}]}]}`)
	if got := client.AutoCheckStatus(); got != AutoCheckUnknown {
		t.Fatalf("before any lookup = %q", got)
	}
	if types := client.DocumentVerificationIDTypes(ctx, "NG"); len(types) != 0 {
		t.Fatalf("types = %v", types)
	}
	if got := client.AutoCheckStatus(); got != AutoCheckNoUsableIDType {
		t.Fatalf("status = %q, want no_usable_id_type", got)
	}

	ok := smileConfigClient(t, 200, `{"valid_documents":[{"country":{"code":"NG"},"id_types":[{"code":"DRIVERS_LICENSE"},{"code":"IDENTITY_CARD"},{"code":"PASSPORT"},{"code":"RESIDENT_ID"},{"code":"VOTER_ID"},{"code":"TRAVEL_DOC"}]},{"country":{"code":"GH"},"id_types":[{"code":"GHANA_CARD"}]}]}`)
	if got := strings.Join(ok.DocumentVerificationIDTypes(ctx, "NG"), ","); got != "DRIVERS_LICENSE,IDENTITY_CARD,PASSPORT,RESIDENT_ID,VOTER_ID" {
		t.Fatalf("types = %q", got)
	}
	if got := ok.AutoCheckStatus(); got != AutoCheckAvailable {
		t.Fatalf("status = %q, want available", got)
	}
}

func TestAutoCheckStatusLookupFailed(t *testing.T) {
	for name, c := range map[string]*SmileIDClient{
		"http error": smileConfigClient(t, 403, `{"message":"forbidden"}`),
		"bad json":   smileConfigClient(t, 200, `not json`),
	} {
		if types := c.DocumentVerificationIDTypes(context.Background(), "NG"); len(types) != 0 {
			t.Fatalf("%s: types = %v", name, types)
		}
		if got := c.AutoCheckStatus(); got != AutoCheckLookupFailed {
			t.Fatalf("%s: status = %q, want lookup_failed", name, got)
		}
	}
}
