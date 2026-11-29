package services

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type KYCSubmitInput struct {
	ProviderRef string `json:"providerVerificationRef,omitempty"`
	IDType      string `json:"idType,omitempty"`
	IDNumber    string `json:"idNumber,omitempty"`
	DocumentURL string `json:"documentUrl,omitempty"`
	SelfieURL   string `json:"selfieUrl,omitempty"`
}

type KYCStatusResponse struct {
	Status          db.KYCStatus `json:"status"`
	ProviderRef     string       `json:"providerRef,omitempty"`
	SubmittedAt     *time.Time   `json:"submittedAt,omitempty"`
	SlaExpiresAt    *time.Time   `json:"slaExpiresAt,omitempty"`
	RejectionReason string       `json:"rejectionReason,omitempty"`
	RequiresAction  bool         `json:"requiresAction"`
	Message         string       `json:"message"`
	// Stage tells the UI what to show: not_started (no verification, or a
	// Smile ID session the user never finished), awaiting_result (capture
	// submitted, waiting for Smile ID), in_review, approved, or rejected.
	Stage string `json:"stage"`
}

const (
	KYCStageNotStarted     = "not_started"
	KYCStageAwaitingResult = "awaiting_result"
	KYCStageInReview       = "in_review"
	KYCStageApproved       = "approved"
	KYCStageRejected       = "rejected"
)

// ErrKYCSessionNotFound means no open Smile ID session matches the request.
var ErrKYCSessionNotFound = errors.New("Smile ID session not found")

// MarkSmileIDCaptureSubmitted records that the user finished Smile ID's
// capture flow for a session, so they see "awaiting result" rather than the
// start button while Smile ID processes it.
func (s *KYCService) MarkSmileIDCaptureSubmitted(_ context.Context, userID uuid.UUID, sessionID string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	for _, record := range s.Verifications[userID] {
		if record.ProviderRef != sessionID {
			continue
		}
		if record.Status != db.KYCPending {
			return nil // Smile ID's result already arrived.
		}
		metadata := map[string]any{}
		_ = json.Unmarshal(record.Metadata, &metadata)
		metadata["captureSubmittedAt"] = time.Now().UTC().Format(time.RFC3339)
		encoded, err := json.Marshal(metadata)
		if err != nil {
			return err
		}
		record.Metadata = encoded
		record.UpdatedAt = time.Now()
		return nil
	}
	return ErrKYCSessionNotFound
}

func captureSubmitted(record *db.UserVerification) bool {
	var metadata struct {
		CaptureSubmittedAt string `json:"captureSubmittedAt"`
	}
	_ = json.Unmarshal(record.Metadata, &metadata)
	return metadata.CaptureSubmittedAt != ""
}

type SmileIDWebSession struct {
	Token       string `json:"token"`
	Environment string `json:"environment"`
	PartnerID   string `json:"partnerId"`
	CallbackURL string `json:"callbackUrl"`
	SessionID   string `json:"sessionId"`
	// UserID and JobID are the values the token was issued for; the widget
	// must send them back as partner_params or Smile ID rejects the session.
	UserID      string `json:"userId"`
	JobID       string `json:"jobId"`
	PartnerName string `json:"partnerName"`
	LogoURL     string `json:"logoUrl"`
	PolicyURL   string `json:"policyUrl"`
	ThemeColor  string `json:"themeColor"`
}

type SmileIDClient struct {
	partnerID   string
	apiKey      string
	apiBaseURL  string
	environment string
	httpClient  *http.Client
}

type SmileIDClientConfig struct {
	Environment string
	APIBaseURL  string
	HTTPClient  *http.Client
}

func NewSmileIDClient(partnerID, apiKey string, configs ...SmileIDClientConfig) *SmileIDClient {
	config := SmileIDClientConfig{}
	if len(configs) > 0 {
		config = configs[0]
	}
	if config.Environment == "" {
		config.Environment = strings.ToLower(strings.TrimSpace(os.Getenv("SMILE_ID_ENVIRONMENT")))
	}
	config.Environment = strings.ToLower(strings.TrimSpace(config.Environment))
	if config.Environment == "" {
		config.Environment = "sandbox"
	}
	if config.APIBaseURL == "" {
		if config.Environment == "production" {
			config.APIBaseURL = "https://api.smileidentity.com"
		} else {
			config.APIBaseURL = "https://testapi.smileidentity.com"
		}
	}
	if config.HTTPClient == nil {
		config.HTTPClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &SmileIDClient{
		partnerID:   partnerID,
		apiKey:      apiKey,
		apiBaseURL:  strings.TrimRight(config.APIBaseURL, "/"),
		environment: config.Environment,
		httpClient:  config.HTTPClient,
	}
}

func (c *SmileIDClient) CreateWebToken(
	ctx context.Context,
	userID, sessionID uuid.UUID,
	callbackURL string,
) (string, error) {
	if c.partnerID == "" || c.apiKey == "" {
		return "", errors.New("Smile ID is not configured")
	}
	if c.environment != "sandbox" && c.environment != "production" {
		return "", errors.New("SMILE_ID_ENVIRONMENT must be sandbox or production")
	}
	if callbackURL == "" {
		return "", errors.New("SMILE_ID_CALLBACK_URL must be configured")
	}
	callback, err := url.Parse(callbackURL)
	if err != nil || callback.Scheme != "https" || callback.Host == "" {
		return "", errors.New("Smile ID callback URL must be an absolute HTTPS URL")
	}

	// Web SDK token request: JSON signed with the partner signature
	// (HMAC-SHA256 of timestamp + partner ID + "sid_request"). The job ID is
	// our session ID, so Smile ID's callback can be matched back to it.
	timestamp := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	payload, err := json.Marshal(map[string]string{
		"partner_id":   c.partnerID,
		"timestamp":    timestamp,
		"signature":    c.signature(timestamp),
		"user_id":      userID.String(),
		"job_id":       sessionID.String(),
		"product":      "biometric_kyc",
		"callback_url": callbackURL,
	})
	if err != nil {
		return "", fmt.Errorf("encode Smile ID token request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.apiBaseURL+"/v1/token", bytes.NewReader(payload))
	if err != nil {
		return "", fmt.Errorf("create Smile ID token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	// Smile ID's Cloudflare blocks generic HTTP client user agents (error 1010).
	req.Header.Set("User-Agent", smileIDUserAgent)

	res, err := c.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("request Smile ID Web SDK token: %w", err)
	}
	defer res.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", fmt.Errorf("read Smile ID token response: %w", err)
	}
	var response struct {
		Token   string `json:"token"`
		Error   string `json:"error"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(responseBody, &response)
	if res.StatusCode != http.StatusOK || response.Token == "" {
		reason := response.Error
		if reason == "" {
			reason = response.Message
		}
		if reason != "" {
			return "", fmt.Errorf("Smile ID token request failed (HTTP %d): %s", res.StatusCode, reason)
		}
		return "", fmt.Errorf("Smile ID token request failed (HTTP %d)", res.StatusCode)
	}
	return response.Token, nil
}

const smileIDUserAgent = "Scrowpoint-Backend/1.0"

// signature is Smile ID's partner signature, used both to sign requests and
// to check callbacks.
func (c *SmileIDClient) signature(timestamp string) string {
	mac := hmac.New(sha256.New, []byte(c.apiKey))
	_, _ = mac.Write([]byte(timestamp + c.partnerID + "sid_request"))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func (c *SmileIDClient) VerifyWebhookSignature(timestamp, signature string) bool {
	if c.partnerID == "" || c.apiKey == "" || timestamp == "" || signature == "" {
		return false
	}
	return hmac.Equal([]byte(c.signature(timestamp)), []byte(signature))
}

type KYCService struct {
	Mu            sync.RWMutex
	authService   *AuthService
	smileIDClient *SmileIDClient
	Verifications map[uuid.UUID][]*db.UserVerification
	activeJobMap  map[string]uuid.UUID
}

func NewKYCService(authService *AuthService, smileClient *SmileIDClient) *KYCService {
	return &KYCService{
		authService:   authService,
		smileIDClient: smileClient,
		Verifications: make(map[uuid.UUID][]*db.UserVerification),
		activeJobMap:  make(map[string]uuid.UUID),
	}
}

func (s *KYCService) SubmitKYC(ctx context.Context, userID uuid.UUID, in KYCSubmitInput) (*db.UserVerification, error) {
	if in.ProviderRef != "" {
		return nil, errors.New("Smile ID results can only be recorded from a verified provider webhook")
	}
	if in.DocumentURL == "" && in.SelfieURL == "" {
		return nil, errors.New("private identity document or selfie upload is required")
	}

	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	now := time.Now()
	initialStatus := db.KYCManualReviewRequired
	providerRef := "manual_" + uuid.NewString()

	metadataObj := map[string]interface{}{
		"provider":    "manual_review",
		"idType":      in.IDType,
		"documentUrl": in.DocumentURL,
		"selfieUrl":   in.SelfieURL,
		"submittedAt": now.Format(time.RFC3339),
		"slaWindow":   "24-48 hours",
	}
	metadataBytes, _ := json.Marshal(metadataObj)

	verification := &db.UserVerification{
		ID:          uuid.New(),
		UserID:      user.ID,
		ProviderRef: providerRef,
		Status:      initialStatus,
		Metadata:    metadataBytes,
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	s.authService.Mu.Lock()
	user.KYCStatus = initialStatus
	user.UpdatedAt = now
	s.authService.Mu.Unlock()

	s.Verifications[user.ID] = append(s.Verifications[user.ID], verification)
	s.activeJobMap[providerRef] = user.ID

	return verification, nil
}

func (s *KYCService) StartSmileIDSession(
	ctx context.Context,
	userID uuid.UUID,
	callbackURL, frontendBaseURL string,
) (*SmileIDWebSession, error) {
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	// Starting a new session sets the status back to pending, which would
	// strip an approved user's verified status.
	if user.KYCStatus == db.KYCApproved {
		return nil, ErrKYCAlreadyApproved
	}
	sessionID := uuid.New()
	token, err := s.smileIDClient.CreateWebToken(ctx, userID, sessionID, callbackURL)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	verification := &db.UserVerification{
		ID:          uuid.New(),
		UserID:      user.ID,
		ProviderRef: sessionID.String(),
		Status:      db.KYCPending,
		Metadata:    []byte(`{"provider":"SmileID","product":"biometric_kyc"}`),
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	s.Mu.Lock()
	s.Verifications[user.ID] = append(s.Verifications[user.ID], verification)
	s.activeJobMap[sessionID.String()] = user.ID
	s.Mu.Unlock()

	s.authService.Mu.Lock()
	user.KYCStatus = db.KYCPending
	user.UpdatedAt = now
	s.authService.Mu.Unlock()

	environment := s.smileIDClient.environment
	if environment == "" {
		environment = "sandbox"
	}
	baseURL := strings.TrimRight(frontendBaseURL, "/")
	if baseURL == "" {
		baseURL = "http://localhost:3000"
	}
	return &SmileIDWebSession{
		Token:       token,
		Environment: environment,
		PartnerID:   s.smileIDClient.partnerID,
		CallbackURL: callbackURL,
		SessionID:   sessionID.String(),
		UserID:      userID.String(),
		JobID:       sessionID.String(),
		PartnerName: "Scrowpoint",
		LogoURL:     baseURL + "/favicon.ico",
		PolicyURL:   baseURL + "/legal/privacy",
		ThemeColor:  "#FF5A25",
	}, nil
}

// ErrKYCAlreadyApproved is returned when a verified user tries to start KYC again.
var ErrKYCAlreadyApproved = errors.New("your identity is already verified")

// HandleSmileIDWebhook records a Smile ID result. Smile ID returns the
// signature and timestamp inside the callback body; header values are used
// when present.
func (s *KYCService) HandleSmileIDWebhook(timestamp, signature string, payload []byte) error {
	if timestamp == "" || signature == "" {
		var signed struct {
			Timestamp json.RawMessage `json:"timestamp"`
			Signature string          `json:"signature"`
		}
		if err := json.Unmarshal(payload, &signed); err == nil {
			if signature == "" {
				signature = signed.Signature
			}
			if timestamp == "" {
				timestamp = rawJSONString(signed.Timestamp)
			}
		}
	}
	if !s.smileIDClient.VerifyWebhookSignature(timestamp, signature) {
		return errors.New("invalid Smile ID webhook signature")
	}
	type partnerParams struct {
		InternalReference string `json:"internal_reference"`
		InternalUserID    string `json:"internal_user_id"`
		JobID             string `json:"job_id"`
		UserID            string `json:"user_id"`
	}
	var event struct {
		Product            string        `json:"product"`
		Status             string        `json:"status"`
		Reason             string        `json:"reason"`
		Message            string        `json:"message"`
		PartnerParams      partnerParams `json:"partner_params"`
		PartnerParamsUpper partnerParams `json:"PartnerParams"`
		// Legacy (v1) job result callbacks carry a ResultCode instead of status.
		ResultCode string `json:"ResultCode"`
		ResultText string `json:"ResultText"`
		SmileJobID string `json:"SmileJobID"`
	}
	if err := json.Unmarshal(payload, &event); err != nil {
		return errors.New("invalid Smile ID webhook payload")
	}
	if event.Product != "" && event.Product != "biometric_kyc" {
		return fmt.Errorf("unsupported Smile ID product %q", event.Product)
	}
	// The session ID is sent both as our internal_reference and as the job_id
	// in the token request; accept whichever the callback carries.
	params := event.PartnerParams
	if params == (partnerParams{}) {
		params = event.PartnerParamsUpper
	}
	reference := params.InternalReference
	if reference == "" {
		reference = params.JobID
	}
	userRef := params.InternalUserID
	if userRef == "" {
		userRef = params.UserID
	}
	sessionID, err := uuid.Parse(reference)
	if err != nil {
		logUnrecognisedSmileIDPayload(payload)
		return errors.New("Smile ID webhook is missing a valid session reference")
	}
	var expectedUserID uuid.UUID
	if userRef != "" {
		expectedUserID, err = uuid.Parse(userRef)
		if err != nil {
			return errors.New("Smile ID webhook has an invalid user reference")
		}
	}

	var status db.KYCStatus
	var reviewReason string
	if event.Status == "" && event.ResultCode != "" {
		var known bool
		status, known = smileIDLegacyResultStatus(event.ResultCode)
		// Codes, not personal data, so they're safe to log for support.
		log.Printf("[KYC] Smile ID result for session %s (job %s): %s %q",
			sessionID, event.SmileJobID, event.ResultCode, event.ResultText)
		if !known {
			// Smile ID also sends an ID-information callback per job; codes
			// outside the decision table must not change the user's status.
			return ErrSmileIDResultIgnored
		}
		if status != db.KYCApproved {
			reviewReason = event.ResultText
		}
		event.Status = "legacy"
	}
	switch strings.ToLower(event.Status) {
	case "legacy":
		// Already mapped from ResultCode above.
	case "clear":
		status = db.KYCApproved
	case "attention":
		status = db.KYCManualReviewRequired
		reviewReason = event.Message
	case "block":
		status = db.KYCRejected
		reviewReason = event.Message
	case "error":
		status = db.KYCManualReviewRequired
		reviewReason = event.Message
	default:
		logUnrecognisedSmileIDPayload(payload)
		return fmt.Errorf("unsupported Smile ID verification status %q", event.Status)
	}
	if reviewReason == "" && status == db.KYCRejected {
		reviewReason = event.Reason
	}

	return s.applySmileIDResult(sessionID.String(), expectedUserID, status, reviewReason)
}

// applySmileIDResult records a Smile ID decision on the verification for
// sessionID and on the user. expectedUserID, when set, must own the session.
func (s *KYCService) applySmileIDResult(sessionID string, expectedUserID uuid.UUID, status db.KYCStatus, reviewReason string) error {
	s.Mu.Lock()
	userID, exists := s.activeJobMap[sessionID]
	if !exists || (expectedUserID != uuid.Nil && userID != expectedUserID) {
		s.Mu.Unlock()
		return errors.New("Smile ID webhook session does not match an active user verification")
	}
	var verification *db.UserVerification
	for _, record := range s.Verifications[userID] {
		if record.ProviderRef == sessionID {
			verification = record
			break
		}
	}
	if verification == nil {
		s.Mu.Unlock()
		return errors.New("Smile ID verification record not found")
	}
	now := time.Now()
	verification.Status = status
	verification.RejectionReason = reviewReason
	verification.UpdatedAt = now
	s.Mu.Unlock()

	s.authService.Mu.Lock()
	user := s.authService.UsersByID[userID]
	if user == nil {
		s.authService.Mu.Unlock()
		return errors.New("Smile ID verification user not found")
	}
	user.KYCStatus = status
	user.UpdatedAt = now
	s.authService.Mu.Unlock()
	return nil
}

func (s *KYCService) GetStatus(ctx context.Context, userID uuid.UUID) (*KYCStatusResponse, error) {
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	s.Mu.RLock()
	defer s.Mu.RUnlock()

	history := s.Verifications[user.ID]
	var latest *db.UserVerification
	if len(history) > 0 {
		latest = history[len(history)-1]
	}

	var submittedAt *time.Time
	var slaExpiresAt *time.Time
	var reason string
	var providerRef string

	if latest != nil {
		submittedAt = &latest.CreatedAt
		t := latest.CreatedAt.Add(48 * time.Hour)
		slaExpiresAt = &t
		reason = latest.RejectionReason
		providerRef = latest.ProviderRef
	}

	var msg, stage string
	var requiresAction bool

	switch user.KYCStatus {
	case db.KYCApproved:
		msg = "Identity successfully verified. Full escrow buying and selling enabled."
		stage = KYCStageApproved
	case db.KYCPending:
		// New accounts start as pending, so pending alone doesn't mean the
		// user submitted anything.
		if latest == nil || (latest.Status == db.KYCPending && !captureSubmitted(latest)) {
			msg = "Verify your identity to unlock escrow buying and selling."
			stage = KYCStageNotStarted
			requiresAction = true
			submittedAt, slaExpiresAt = nil, nil
		} else {
			msg = "Identity review pending. Verification typically completes within 24 to 48 hours."
			stage = KYCStageAwaitingResult
		}
	case db.KYCManualReviewRequired:
		msg = "Automated verification encountered a delay. A compliance officer is reviewing your credentials manually."
		stage = KYCStageInReview
	case db.KYCRejected:
		msg = "Identity verification was declined. Please submit a clear, non-expired government ID and selfie."
		requiresAction = true
		stage = KYCStageRejected
	}

	return &KYCStatusResponse{
		Status:          user.KYCStatus,
		ProviderRef:     providerRef,
		SubmittedAt:     submittedAt,
		SlaExpiresAt:    slaExpiresAt,
		RejectionReason: reason,
		RequiresAction:  requiresAction,
		Message:         msg,
		Stage:           stage,
	}, nil
}

func (s *KYCService) GetHistory(ctx context.Context, userID uuid.UUID) ([]db.UserVerification, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	records := s.Verifications[userID]
	var res []db.UserVerification
	for _, rec := range records {
		res = append(res, *rec)
	}
	return res, nil
}

// PendingKYCReview is one identity submission waiting for an admin decision.
type PendingKYCReview struct {
	ID          uuid.UUID    `json:"id"`
	UserID      uuid.UUID    `json:"userId"`
	FullName    string       `json:"fullName"`
	Email       string       `json:"email"`
	IDType      string       `json:"idType"`
	Status      db.KYCStatus `json:"status"`
	SubmittedAt time.Time    `json:"submittedAt"`
}

// ListPendingReviews returns submissions awaiting a manual decision, oldest first.
func (s *KYCService) ListPendingReviews(ctx context.Context) []PendingKYCReview {
	s.Mu.RLock()
	var pending []db.UserVerification
	for _, list := range s.Verifications {
		for _, v := range list {
			if v.Status == db.KYCPending || v.Status == db.KYCManualReviewRequired {
				pending = append(pending, *v)
			}
		}
	}
	s.Mu.RUnlock()

	reviews := make([]PendingKYCReview, 0, len(pending))
	for _, v := range pending {
		review := PendingKYCReview{ID: v.ID, UserID: v.UserID, Status: v.Status, SubmittedAt: v.CreatedAt}
		var meta struct {
			IDType string `json:"idType"`
		}
		if json.Unmarshal(v.Metadata, &meta) == nil {
			review.IDType = meta.IDType
		}
		if user, err := s.authService.GetUserByID(ctx, v.UserID); err == nil {
			review.FullName = user.Name
			review.Email = user.Email
		}
		reviews = append(reviews, review)
	}
	sort.Slice(reviews, func(i, j int) bool { return reviews[i].SubmittedAt.Before(reviews[j].SubmittedAt) })
	return reviews
}

func (s *KYCService) AdminReviewDecision(ctx context.Context, verificationID uuid.UUID, approve bool, reason string) (*db.UserVerification, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	// Exact match only: a decision must never land on a different person's
	// verification because an ID was mistyped or stale.
	var target *db.UserVerification
	for _, list := range s.Verifications {
		for _, v := range list {
			if v.ID == verificationID {
				target = v
				break
			}
		}
	}
	if target == nil {
		return nil, errors.New("verification record not found")
	}

	now := time.Now()
	target.UpdatedAt = now

	user, err := s.authService.GetUserByID(ctx, target.UserID)
	if err != nil {
		return nil, err
	}

	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	if approve {
		target.Status = db.KYCApproved
		target.RejectionReason = ""
		user.KYCStatus = db.KYCApproved
	} else {
		target.Status = db.KYCRejected
		target.RejectionReason = reason
		user.KYCStatus = db.KYCRejected
	}
	user.UpdatedAt = now

	return target, nil
}

// rawJSONString returns a JSON string's value, or the literal text of a JSON
// number, so a timestamp signs the same however Smile ID encodes it.
func rawJSONString(raw json.RawMessage) string {
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	return strings.TrimSpace(string(raw))
}

// logUnrecognisedSmileIDPayload logs only the field names of a signed callback
// the backend couldn't interpret, so the format can be fixed without writing
// identity data (names, ID numbers, images) to the logs.
func logUnrecognisedSmileIDPayload(payload []byte) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(payload, &fields); err != nil {
		log.Printf("[KYC] Smile ID callback is not a JSON object (%d bytes)", len(payload))
		return
	}
	names := make([]string, 0, len(fields))
	for name := range fields {
		names = append(names, name)
	}
	sort.Strings(names)
	log.Printf("[KYC] Unrecognised Smile ID callback format; fields: %s", strings.Join(names, ", "))
}

// ErrSmileIDResultIgnored means a signed Smile ID callback was valid but
// carried no verification decision (e.g. the ID-information callback), so
// nothing was changed. It should still be acknowledged.
var ErrSmileIDResultIgnored = errors.New("Smile ID callback carried no verification decision")

// smileIDLegacyResultStatus maps Biometric KYC result codes from the legacy
// (v1) API to a KYC status. Source: Smile ID's Biometric KYC result code
// tables (legacy-docs.usesmileid.com/products/for-individuals-kyc/biometric-kyc).
// Only explicit passes approve; provisional, "with attention", and error
// results go to manual review; codes not listed are ignored.
func smileIDLegacyResultStatus(code string) (db.KYCStatus, bool) {
	switch code {
	case "0810", // Enroll User / Machine Judgement - PASS
		"1210": // Enroll User / Human Judgement - PASS
		return db.KYCApproved, true
	case "0812", // Machine Judgement - Pure Provisional
		"0815", // Machine Judgement - Provisional - Compare Unsure
		"0814", // Machine Judgement - Provisional - Possible Spoof
		"1213", // Human Judgement - Provisional - Liveliness Unsure
		"0817", // Approved with Attention - Suspicious Device Detected
		"1015", // Error - Queried Database Unavailable
		"0908", // Error - Issuer not available
		"1016", // Error - Need to Activate Product
		"2209": // Error - User already enrolled with user_id
		return db.KYCManualReviewRequired, true
	case "0811", // Machine Judgement - FAIL - Compare Rejected
		"0813", // Machine Judgement - FAIL, Possible Spoof
		"1211", // Human Judgement - FAIL - Human Compare Failed
		"1212", // Human Judgement - Spoof Detected
		"0911", // No Face Found / images unusable
		"0912", // Image Quality Judged Too Poor
		"1013", // Invalid ID
		"1014", // Unsupported ID number format
		"0001", // Data invalid / system error / images unusable
		"0903", // Zip corrupt
		"0907": // FAIL - Possible Spoof - Strict Setting
		return db.KYCRejected, true
	}
	return "", false
}

// SmileIDJobResult is the outcome of a Smile ID job_status lookup.
type SmileIDJobResult struct {
	Complete   bool
	ResultCode string
	ResultText string
}

// JobStatus asks Smile ID for a job's result. It's the fallback for when a
// result callback never arrives (tunnel down, deploy, network error).
func (c *SmileIDClient) JobStatus(ctx context.Context, userID, jobID string) (*SmileIDJobResult, error) {
	if c.partnerID == "" || c.apiKey == "" {
		return nil, errors.New("Smile ID is not configured")
	}
	timestamp := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	payload, err := json.Marshal(map[string]any{
		"partner_id":  c.partnerID,
		"timestamp":   timestamp,
		"signature":   c.signature(timestamp),
		"user_id":     userID,
		"job_id":      jobID,
		"image_links": false,
		"history":     false,
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.apiBaseURL+"/v1/job_status", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", smileIDUserAgent)
	res, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request Smile ID job status: %w", err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read Smile ID job status: %w", err)
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Smile ID job status failed (HTTP %d)", res.StatusCode)
	}
	var response struct {
		JobComplete bool            `json:"job_complete"`
		Result      json.RawMessage `json:"result"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode Smile ID job status: %w", err)
	}
	out := &SmileIDJobResult{Complete: response.JobComplete}
	// While a job is running, "result" can be a plain string.
	var result struct {
		ResultCode string `json:"ResultCode"`
		ResultText string `json:"ResultText"`
	}
	if json.Unmarshal(response.Result, &result) == nil {
		out.ResultCode, out.ResultText = result.ResultCode, result.ResultText
	}
	return out, nil
}

// Smile ID job reconciliation window: wait this long after the user finishes
// capture before asking Smile ID, and stop asking after this long.
const (
	smileIDReconcileAfter   = 2 * time.Minute
	smileIDReconcileGiveUp  = 48 * time.Hour
	smileIDReconcileTimeout = 15 * time.Second
)

type pendingSmileIDJob struct {
	userID    uuid.UUID
	sessionID string
}

// ReconcilePendingSmileIDJobs looks up Smile ID results for submitted jobs
// that are still waiting after smileIDReconcileAfter, and records any
// decision. It returns how many verifications it updated.
func (s *KYCService) ReconcilePendingSmileIDJobs(ctx context.Context) int {
	now := time.Now()
	var jobs []pendingSmileIDJob
	s.Mu.RLock()
	for userID, records := range s.Verifications {
		for _, record := range records {
			if record.Status != db.KYCPending {
				continue
			}
			var metadata struct {
				CaptureSubmittedAt string `json:"captureSubmittedAt"`
			}
			_ = json.Unmarshal(record.Metadata, &metadata)
			submittedAt, err := time.Parse(time.RFC3339, metadata.CaptureSubmittedAt)
			if err != nil {
				continue // capture never finished, so Smile ID has no job
			}
			if age := now.Sub(submittedAt); age < smileIDReconcileAfter || age > smileIDReconcileGiveUp {
				continue
			}
			jobs = append(jobs, pendingSmileIDJob{userID: userID, sessionID: record.ProviderRef})
		}
	}
	s.Mu.RUnlock()

	updated := 0
	for _, job := range jobs {
		lookupCtx, cancel := context.WithTimeout(ctx, smileIDReconcileTimeout)
		result, err := s.smileIDClient.JobStatus(lookupCtx, job.userID.String(), job.sessionID)
		cancel()
		if err != nil {
			log.Printf("[KYC] Smile ID job status for session %s: %v", job.sessionID, err)
			continue
		}
		if !result.Complete || result.ResultCode == "" {
			continue
		}
		status, known := smileIDLegacyResultStatus(result.ResultCode)
		log.Printf("[KYC] Smile ID job status for session %s: %s %q", job.sessionID, result.ResultCode, result.ResultText)
		if !known {
			continue
		}
		reason := ""
		if status != db.KYCApproved {
			reason = result.ResultText
		}
		if err := s.applySmileIDResult(job.sessionID, job.userID, status, reason); err != nil {
			log.Printf("[KYC] Could not record Smile ID result for session %s: %v", job.sessionID, err)
			continue
		}
		updated++
	}
	return updated
}

// RunSmileIDReconciler calls ReconcilePendingSmileIDJobs every interval until
// ctx ends, calling onUpdate (e.g. to persist state) when anything changed.
func (s *KYCService) RunSmileIDReconciler(ctx context.Context, interval time.Duration, onUpdate func(context.Context) error) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if n := s.ReconcilePendingSmileIDJobs(ctx); n > 0 && onUpdate != nil {
				if err := onUpdate(ctx); err != nil {
					log.Printf("[KYC] Could not persist reconciled Smile ID results: %v", err)
				}
			}
		}
	}
}
