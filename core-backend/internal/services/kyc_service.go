package services

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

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
	// SandboxOutcomes lists Smile ID's test identities, only when talking to
	// Smile ID's sandbox, so testers can choose the result they want.
	SandboxOutcomes []SandboxOutcome `json:"sandboxOutcomes,omitempty"`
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
// smileJobID is Smile ID's own job id ("job_..."), reported by the Web SDK;
// it's what the v3 status endpoint looks jobs up by.
func (s *KYCService) MarkSmileIDCaptureSubmitted(_ context.Context, userID uuid.UUID, sessionID, smileJobID string) error {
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
		if _, already := metadata["captureSubmittedAt"]; !already {
			s.events.emit(Event{Kind: EventIdentitySubmitted, UserID: userID})
		}
		metadata["captureSubmittedAt"] = time.Now().UTC().Format(time.RFC3339)
		if smileJobID = strings.TrimSpace(smileJobID); smileJobID != "" {
			metadata["smileJobId"] = smileJobID
		}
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
	UserID string `json:"userId"`
	JobID  string `json:"jobId"`
	// UserDetailsBound is true when the token already carries the person's
	// names and email (a sandbox test identity), so the page mustn't send its own.
	UserDetailsBound bool `json:"userDetailsBound"`
	// IDTypes are the Nigerian ID document types the widget may offer (Smile
	// ID's supported documents, kept to our allowlist).
	IDTypes     []string `json:"idTypes"`
	PartnerName string   `json:"partnerName"`
	LogoURL     string   `json:"logoUrl"`
	PolicyURL   string   `json:"policyUrl"`
	ThemeColor  string   `json:"themeColor"`
}

type SmileIDClient struct {
	partnerID   string
	apiKey      string
	apiBaseURL  string
	environment string
	httpClient  *http.Client

	autoCheckMu     sync.Mutex
	autoCheckStatus string
}

// Values for SmileIDClient.AutoCheckStatus: what the last look at the Smile ID
// account's enabled ID types found.
const (
	// AutoCheckUnknown: no session has been started since the server began.
	AutoCheckUnknown = "unknown"
	// AutoCheckAvailable: at least one ID document type we accept is listed.
	AutoCheckAvailable = "available"
	// AutoCheckNoUsableIDType: Smile ID's list has none of the ID documents we
	// accept for the country.
	AutoCheckNoUsableIDType = "no_usable_id_type"
	// AutoCheckLookupFailed: Smile ID's config answer couldn't be fetched or read.
	AutoCheckLookupFailed = "lookup_failed"
)

// AutoCheckStatus reports the outcome of the last ID type lookup, for /health.
func (c *SmileIDClient) AutoCheckStatus() string {
	if c == nil {
		return AutoCheckUnknown
	}
	c.autoCheckMu.Lock()
	defer c.autoCheckMu.Unlock()
	if c.autoCheckStatus == "" {
		return AutoCheckUnknown
	}
	return c.autoCheckStatus
}

// setAutoCheckStatus records a lookup outcome and says whether it changed, so
// the caller can log once per change instead of once per seller.
func (c *SmileIDClient) setAutoCheckStatus(status string) (changed bool) {
	c.autoCheckMu.Lock()
	defer c.autoCheckMu.Unlock()
	changed = c.autoCheckStatus != status
	c.autoCheckStatus = status
	return changed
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
	callbackURL, sandboxOutcome string,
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

	// The job ID and internal reference are our session ID, so Smile ID's
	// webhook (which echoes partner_params) can be matched back to it.
	partnerParams, err := json.Marshal(map[string]string{
		"job_id":             sessionID.String(),
		"internal_reference": sessionID.String(),
	})
	if err != nil {
		return "", fmt.Errorf("encode Smile ID partner parameters: %w", err)
	}
	// Document Verification reads the name and date of birth from the ID
	// document itself, so in production the token carries only the callback and
	// the widget asks for the person's details. The sandbox refuses anyone who
	// isn't one of its test identities (HTTP 400), so there the token carries
	// one, which also skips the widget's details form.
	payload := map[string]string{"callback_url": callbackURL}
	if identity, ok := sandboxTestIdentity(c.environment, sandboxOutcome); ok {
		payload["given_names"] = identity.givenNames
		payload["last_name"] = identity.lastName
		payload["email"] = identity.email
	}
	encodedPayload, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("encode Smile ID token payload: %w", err)
	}
	return c.mintV3Token(ctx, map[string]string{
		"product":        smileIDProductDocV,
		"user_id":        userID.String(),
		"partner_params": string(partnerParams),
		"payload":        string(encodedPayload),
	})
}

// mintV3Token requests a short-lived v3 JWT (POST /v3/token), authenticated
// with the partner ID and API key headers. fields go in the multipart body.
func (c *SmileIDClient) mintV3Token(ctx context.Context, fields map[string]string) (string, error) {
	if c.partnerID == "" || c.apiKey == "" {
		return "", errors.New("Smile ID is not configured")
	}
	body := &bytes.Buffer{}
	form := multipart.NewWriter(body)
	for name, value := range fields {
		if err := form.WriteField(name, value); err != nil {
			return "", fmt.Errorf("write Smile ID token field %s: %w", name, err)
		}
	}
	if err := form.Close(); err != nil {
		return "", fmt.Errorf("finish Smile ID token request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.apiBaseURL+"/v3/token", body)
	if err != nil {
		return "", fmt.Errorf("create Smile ID token request: %w", err)
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Accept", "application/json")
	req.Header.Set("smileid-partner-id", c.partnerID)
	req.Header.Set("smileid-api-key", c.apiKey)
	// Smile ID's Cloudflare blocks generic HTTP client user agents (error 1010).
	req.Header.Set("User-Agent", smileIDUserAgent)

	res, err := c.httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("request Smile ID token: %w", err)
	}
	defer res.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", fmt.Errorf("read Smile ID token response: %w", err)
	}
	var response struct {
		Token   string `json:"token"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(responseBody, &response)
	if res.StatusCode != http.StatusOK || response.Token == "" {
		if response.Message != "" {
			return "", fmt.Errorf("Smile ID token request failed (HTTP %d): %s", res.StatusCode, response.Message)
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

// Callbacks older than smileIDWebhookMaxAge, or dated more than
// smileIDWebhookMaxAhead in the future, are refused: the signature covers only
// the timestamp and partner ID, so an old valid pair mustn't be reusable.
const (
	smileIDWebhookMaxAge   = 5 * time.Minute
	smileIDWebhookMaxAhead = time.Minute
)

// smileIDClock is the clock the webhook age check uses (replaced in tests).
var smileIDClock = time.Now

// parseSmileIDTimestamp reads Smile ID's timestamp: ISO 8601, or Unix time in
// seconds or milliseconds.
func parseSmileIDTimestamp(value string) (time.Time, bool) {
	value = strings.TrimSpace(value)
	if t, err := time.Parse(time.RFC3339Nano, value); err == nil {
		return t, true
	}
	if n, err := strconv.ParseInt(value, 10, 64); err == nil && n > 0 {
		if n > 1e11 {
			return time.UnixMilli(n), true
		}
		return time.Unix(n, 0), true
	}
	return time.Time{}, false
}

func (c *SmileIDClient) VerifyWebhookSignature(timestamp, signature string) bool {
	if c.partnerID == "" || c.apiKey == "" || timestamp == "" || signature == "" {
		return false
	}
	if !hmac.Equal([]byte(c.signature(timestamp)), []byte(signature)) {
		return false
	}
	sent, ok := parseSmileIDTimestamp(timestamp)
	if !ok {
		return false
	}
	age := smileIDClock().Sub(sent)
	return age <= smileIDWebhookMaxAge && age >= -smileIDWebhookMaxAhead
}

type KYCService struct {
	Mu            sync.RWMutex
	authService   *AuthService
	smileIDClient *SmileIDClient
	Verifications map[uuid.UUID][]*db.UserVerification
	activeJobMap  map[string]uuid.UUID
	events        *Events
}

func NewKYCService(authService *AuthService, smileClient *SmileIDClient) *KYCService {
	return &KYCService{
		authService:   authService,
		smileIDClient: smileClient,
		Verifications: make(map[uuid.UUID][]*db.UserVerification),
		activeJobMap:  make(map[string]uuid.UUID),
	}
}

// SetEvents reports identity-check status changes (for emails and in-app
// notices) to events.
func (s *KYCService) SetEvents(events *Events) { s.events = events }

// IdentityDocumentFolder is where manual-review ID and selfie photos are
// uploaded in the private bucket: identity_documents/<userID>/<uuid>.<ext>.
const IdentityDocumentFolder = "identity_documents"

// ManualIDTypes are the IDs a person can upload for a manual check, with the
// names staff see.
var ManualIDTypes = map[string]string{
	"NIN_SLIP":        "NIN slip or card",
	"DRIVERS_LICENSE": "Driver's licence",
	"PASSPORT":        "International passport",
	"VOTER_ID":        "Voter's card",
}

// Manual submission errors.
var (
	ErrManualIDTypeInvalid  = errors.New("choose the type of ID you're uploading")
	ErrManualIDNumberFormat = errors.New("enter the number printed on your ID")
	ErrManualPhotosRequired = errors.New("upload a photo of your ID and a selfie")
	ErrManualPhotoNotYours  = errors.New("the uploaded photo doesn't belong to this account")
)

// ValidIdentityDocumentKey reports whether key is a photo uploaded to the
// identity folder by userID.
func ValidIdentityDocumentKey(userID uuid.UUID, key string) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != IdentityDocumentFolder || parts[1] != userID.String() {
		return false
	}
	ext := strings.ToLower(filepath.Ext(parts[2]))
	switch ext {
	case ".jpg", ".png", ".webp", ".heic", ".heif":
	default:
		return false
	}
	_, err := uuid.Parse(strings.TrimSuffix(parts[2], ext))
	return err == nil
}

// SubmitKYC records a manual identity check: photos of an ID and a selfie the
// user uploaded because Smile ID couldn't be used. It goes straight to the
// admin review queue. Only the last 4 digits of the ID number are kept.
func (s *KYCService) SubmitKYC(ctx context.Context, userID uuid.UUID, in KYCSubmitInput) (*db.UserVerification, error) {
	if in.ProviderRef != "" {
		return nil, errors.New("Smile ID results can only be recorded from a verified provider webhook")
	}
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if db.IsStaffRole(user.Role) {
		return nil, ErrStaffNoIdentityCheck
	}
	if user.KYCStatus == db.KYCApproved {
		return nil, ErrKYCAlreadyApproved
	}
	idType := strings.ToUpper(strings.TrimSpace(in.IDType))
	if _, ok := ManualIDTypes[idType]; !ok {
		return nil, ErrManualIDTypeInvalid
	}
	idNumber := strings.ToUpper(strings.Join(strings.Fields(in.IDNumber), ""))
	if len(idNumber) < 6 || len(idNumber) > 20 {
		return nil, ErrManualIDNumberFormat
	}
	if in.DocumentURL == "" || in.SelfieURL == "" {
		return nil, ErrManualPhotosRequired
	}
	if !ValidIdentityDocumentKey(user.ID, in.DocumentURL) || !ValidIdentityDocumentKey(user.ID, in.SelfieURL) {
		return nil, ErrManualPhotoNotYours
	}

	now := time.Now()
	providerRef := "manual_" + uuid.NewString()
	metadataBytes, _ := json.Marshal(map[string]interface{}{
		"provider":      "manual_review",
		"idType":        idType,
		"idNumberLast4": idNumber[len(idNumber)-4:],
		"idNumberHash":  IdentityNumberHash(idNumber),
		"documentKey":   in.DocumentURL,
		"selfieKey":     in.SelfieURL,
		"submittedAt":   now.Format(time.RFC3339),
		"slaWindow":     "24-48 hours",
	})
	verification := &db.UserVerification{
		ID:          uuid.New(),
		UserID:      user.ID,
		ProviderRef: providerRef,
		Status:      db.KYCManualReviewRequired,
		Metadata:    metadataBytes,
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	s.Mu.Lock()
	s.Verifications[user.ID] = append(s.Verifications[user.ID], verification)
	s.activeJobMap[providerRef] = user.ID
	s.Mu.Unlock()

	s.authService.Mu.Lock()
	user.KYCStatus = db.KYCManualReviewRequired
	user.UpdatedAt = now
	s.authService.Mu.Unlock()

	s.events.emit(Event{Kind: EventIdentitySubmitted, UserID: user.ID})
	s.events.emit(Event{Kind: EventIdentityInReview, UserID: user.ID, IdentityRef: providerRef})
	copied := *verification
	return &copied, nil
}

// IdentityNumberHash is a keyed fingerprint of an ID number (NIN, BVN,
// licence...), so two accounts using the same ID can be spotted without
// storing the number. The key is IDENTITY_HASH_KEY, else JWT_SECRET.
func IdentityNumberHash(number string) string {
	number = strings.ToUpper(strings.Join(strings.Fields(number), ""))
	if number == "" {
		return ""
	}
	return identityKeyedHash(number)
}

func identityKeyedHash(value string) string {
	key := os.Getenv("IDENTITY_HASH_KEY")
	if key == "" {
		key = os.Getenv("JWT_SECRET")
	}
	if key == "" {
		key = "scrowpoint-identity-dev"
	}
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(value))
	return hex.EncodeToString(mac.Sum(nil))
}

// identityName puts a name in a form that matches however it was written: lower
// case, punctuation and spacing dropped, and the names in alphabetical order, so
// "Fashola Adeola" and "ADEOLA  FASHOLA" are the same.
func identityName(name string) string {
	words := strings.FieldsFunc(strings.ToLower(name), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
	sort.Strings(words)
	return strings.Join(words, " ")
}

// IdentityNameDOBHash is a keyed fingerprint of a verified name plus date of
// birth, so a second account for the same person can be spotted without
// storing a new copy of either. Empty when either is missing.
func IdentityNameDOBHash(name, dob string) string {
	name, dob = identityName(name), strings.TrimSpace(dob)
	if name == "" || dob == "" {
		return ""
	}
	return identityKeyedHash("name-dob:" + name + "|" + dob)
}

// nameDOBHashOnOtherAccount reports whether another user already has an
// approved check with this name-and-date-of-birth fingerprint.
func (s *KYCService) nameDOBHashOnOtherAccount(userID uuid.UUID, hash string) bool {
	if hash == "" {
		return false
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for other, records := range s.Verifications {
		if other == userID {
			continue
		}
		for _, record := range records {
			if record.Status != db.KYCApproved {
				continue
			}
			var meta struct {
				NameDOBHash  string `json:"nameDobHash"`
				VerifiedName string `json:"verifiedName"`
				DateOfBirth  string `json:"dateOfBirth"`
			}
			_ = json.Unmarshal(record.Metadata, &meta)
			// Older approvals and staff approvals carry no stored hash, so
			// work it out from the name and date of birth kept on the record.
			stored := meta.NameDOBHash
			if stored == "" {
				stored = IdentityNameDOBHash(meta.VerifiedName, meta.DateOfBirth)
			}
			if stored == hash {
				return true
			}
		}
	}
	return false
}

// IdentityNumberShared reports whether the ID number on userID's approved
// check is also on another account's check. known is false when there is no
// approved check with a recorded number to compare.
func (s *KYCService) IdentityNumberShared(userID uuid.UUID) (known, shared bool) {
	hashOf := func(record *db.UserVerification) string {
		var meta struct {
			IDNumberHash string `json:"idNumberHash"`
		}
		_ = json.Unmarshal(record.Metadata, &meta)
		return meta.IDNumberHash
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	mine := ""
	for _, record := range s.Verifications[userID] {
		if record.Status == db.KYCApproved {
			if h := hashOf(record); h != "" {
				mine = h
			}
		}
	}
	if mine == "" {
		return false, false
	}
	for other, records := range s.Verifications {
		if other == userID {
			continue
		}
		for _, record := range records {
			if hashOf(record) == mine {
				return true, true
			}
		}
	}
	return true, false
}

// emitIdentityOutcome tells the user about their check once its result is
// final, when their status differs from previous. Repeated results (a
// webhook after the reconciler already recorded it) send nothing.
func (s *KYCService) emitIdentityOutcome(userID uuid.UUID, previous db.KYCStatus, ref string) {
	s.authService.Mu.RLock()
	user := s.authService.UsersByID[userID]
	var status db.KYCStatus
	var legalName string
	if user != nil {
		status, legalName = user.KYCStatus, user.LegalName
	}
	s.authService.Mu.RUnlock()
	if user == nil || status == previous {
		return
	}
	reason := ""
	s.Mu.RLock()
	for _, record := range s.Verifications[userID] {
		if record.ProviderRef == ref {
			reason = record.RejectionReason
		}
	}
	s.Mu.RUnlock()
	switch status {
	case db.KYCApproved:
		s.events.emit(Event{Kind: EventIdentityApproved, UserID: userID, LegalName: legalName})
	case db.KYCManualReviewRequired:
		s.events.emit(Event{Kind: EventIdentityInReview, UserID: userID, IdentityRef: ref})
	case db.KYCRejected:
		s.events.emit(Event{Kind: EventIdentityRejected, UserID: userID, Reason: reason})
	}
}

// StartSmileIDSession mints a Document Verification session (ID document and
// selfie). sandboxOutcome picks the test identity in Smile ID's sandbox and is
// ignored in production.
func (s *KYCService) StartSmileIDSession(
	ctx context.Context,
	userID uuid.UUID,
	callbackURL, frontendBaseURL, sandboxOutcome string,
) (*SmileIDWebSession, error) {
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if db.IsStaffRole(user.Role) {
		return nil, ErrStaffNoIdentityCheck
	}
	// Starting a new session sets the status back to pending, which would
	// strip an approved user's verified status.
	if user.KYCStatus == db.KYCApproved {
		return nil, ErrKYCAlreadyApproved
	}
	if s.smileIDClient.environment != "production" && !sandboxChecksAllowed(frontendBaseURL) {
		return nil, ErrSandboxNotAllowed
	}
	sessionID := uuid.New()
	token, err := s.smileIDClient.CreateWebToken(ctx, userID, sessionID, callbackURL, sandboxOutcome)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	verification := &db.UserVerification{
		ID:          uuid.New(),
		UserID:      user.ID,
		ProviderRef: sessionID.String(),
		Status:      db.KYCPending,
		Metadata:    []byte(`{"provider":"SmileID","product":"` + smileIDProductDocV + `"}`),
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
		IDTypes:     s.smileIDClient.DocumentVerificationIDTypes(ctx, "NG"),
		PartnerName: "Scrowpoint",
		LogoURL:     baseURL + "/favicon.ico",
		PolicyURL:   baseURL + "/legal/privacy",
		ThemeColor:  "#FF5A25",
	}, nil
}

// ErrSandboxNotAllowed stops the live website from running sandbox checks:
// they pass a made-up person, so anyone would be verified.
var ErrSandboxNotAllowed = errors.New("the ID check isn't set up for this site yet")

// sandboxChecksAllowed reports whether the website (FRONTEND_BASE_URL) may run
// sandbox checks: only staging or a local copy. Any other address, including
// an empty or mistyped one, is refused, so a setup mistake can't verify people.
func sandboxChecksAllowed(frontendBaseURL string) bool {
	u, err := url.Parse(strings.TrimSpace(frontendBaseURL))
	if err != nil {
		return false
	}
	switch strings.ToLower(u.Hostname()) {
	case "staging.scrowpoint.com", "localhost", "127.0.0.1":
		return true
	}
	return false
}

// ErrKYCAlreadyApproved is returned when a verified user tries to start KYC again.
var ErrKYCAlreadyApproved = errors.New("your identity is already verified")

func sanitizeForLog(value string) string {
	safe := strings.ReplaceAll(value, "\n", "")
	safe = strings.ReplaceAll(safe, "\r", "")
	return safe
}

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
		// v3: the ID authority's record, present when status is clear/attention.
		IDFields *smileIDFields `json:"id_fields"`
		IDType   string         `json:"id_type"`
		// Legacy (v1) job result callbacks carry a ResultCode instead of status.
		ResultCode string `json:"ResultCode"`
		ResultText string `json:"ResultText"`
		SmileJobID string `json:"SmileJobID"`
	}
	if err := json.Unmarshal(payload, &event); err != nil {
		return errors.New("invalid Smile ID webhook payload")
	}
	// Document Verification is current. "doc_verification" is its older name,
	// and "biometric_kyc" covers sessions started before the switch.
	if event.Product != "" && !smileIDAcceptedProducts[event.Product] {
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
			sessionID, sanitizeForLog(event.SmileJobID), sanitizeForLog(event.ResultCode), sanitizeForLog(event.ResultText))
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
	if event.Status != "legacy" {
		var known bool
		status, reviewReason, known = smileIDV3Decision(event.Status, event.Message, event.Reason)
		safeStatus := strings.ReplaceAll(event.Status, "\n", "")
		safeStatus = strings.ReplaceAll(safeStatus, "\r", "")
		safeReason := strings.ReplaceAll(event.Reason, "\n", "")
		safeReason = strings.ReplaceAll(safeReason, "\r", "")
		log.Printf("[KYC] Smile ID result for session %s: %s %s", sessionID, safeStatus, safeReason)
		if !known {
			logUnrecognisedSmileIDPayload(payload)
			return fmt.Errorf("unsupported Smile ID verification status %q", event.Status)
		}
		// A pass that reads no name off the document can't set the legal name
		// that payouts are matched against, so a person looks at it.
		if status == db.KYCApproved && (event.IDFields == nil || event.IDFields.officialName() == "") {
			status = db.KYCManualReviewRequired
			reviewReason = "The ID check passed but no name could be read from the ID."
		}
	}

	idType := event.IDType
	if idType == "" && event.IDFields != nil {
		idType = event.IDFields.IDType
	}
	return s.settleSmileIDResult(sessionID.String(), expectedUserID, status, reviewReason, idType, event.IDFields)
}

// settleSmileIDResult records a Smile ID decision, stores the verified
// identity (or holds a recovery re-check), and tells the user the final
// result if it changed their status.
func (s *KYCService) settleSmileIDResult(sessionID string, expectedUserID uuid.UUID, status db.KYCStatus, reviewReason, idType string, fields *smileIDFields) error {
	s.Mu.RLock()
	userID := s.activeJobMap[sessionID]
	s.Mu.RUnlock()
	var previous db.KYCStatus
	s.authService.Mu.RLock()
	if user := s.authService.UsersByID[userID]; user != nil {
		previous = user.KYCStatus
	}
	s.authService.Mu.RUnlock()

	// A second account for someone who already has a verified one (same name and
	// date of birth, whichever ID document was used) goes to staff.
	if status == db.KYCApproved && fields != nil && userID != uuid.Nil &&
		s.nameDOBHashOnOtherAccount(userID, IdentityNameDOBHash(fields.officialName(), fields.DateOfBirth)) {
		status = db.KYCManualReviewRequired
		reviewReason = "Another verified account has the same name and date of birth."
	}
	if err := s.applySmileIDResult(sessionID, expectedUserID, status, reviewReason); err != nil {
		if errors.Is(err, errSmileIDResultAlreadyRecorded) {
			return nil // the same result twice: nothing more to record or announce
		}
		return err
	}
	if status == db.KYCApproved && fields != nil {
		s.recordVerifiedIdentity(sessionID, idType, *fields)
	} else if status == db.KYCApproved {
		// No verified name came back, so a recovery re-check can't be settled.
		s.holdRecoveryRecheck(sessionID, "")
	}
	s.emitIdentityOutcome(userID, previous, sessionID)
	return nil
}

// applySmileIDResult records a Smile ID decision on the verification for
// sessionID and on the user. expectedUserID, when set, must own the session.
func (s *KYCService) applySmileIDResult(sessionID string, expectedUserID uuid.UUID, status db.KYCStatus, reviewReason string) error {
	s.Mu.RLock()
	knownUser := s.activeJobMap[sessionID]
	s.Mu.RUnlock()
	s.authService.Mu.RLock()
	var current db.KYCStatus
	if u := s.authService.UsersByID[knownUser]; u != nil {
		current = u.KYCStatus
	}
	s.authService.Mu.RUnlock()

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
	// Only a check still waiting for Smile ID takes a result. One that is
	// already final, or whose user staff (or an earlier result) has settled,
	// keeps its decision; the late result is noted on the record for staff.
	// The same result arriving twice (webhook, then reconciler) is a no-op.
	if verification.Status == status && current == status {
		s.Mu.Unlock()
		return errSmileIDResultAlreadyRecorded
	}
	if verification.Status != db.KYCPending || current == db.KYCApproved {
		metadata := map[string]any{}
		_ = json.Unmarshal(verification.Metadata, &metadata)
		metadata["ignoredResult"] = string(status)
		metadata["ignoredResultAt"] = now.Format(time.RFC3339)
		if encoded, err := json.Marshal(metadata); err == nil {
			verification.Metadata = encoded
		}
		s.Mu.Unlock()
		return ErrSmileIDResultIgnored
	}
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
		SandboxOutcomes: s.sandboxOutcomes(),
	}, nil
}

// sandboxOutcomes returns the test identities testers can pick, only when
// talking to Smile ID's sandbox.
func (s *KYCService) sandboxOutcomes() []SandboxOutcome {
	if s.smileIDClient == nil || s.smileIDClient.environment != "sandbox" {
		return nil
	}
	out := make([]SandboxOutcome, 0, len(smileIDSandboxIdentityOrder))
	for _, key := range smileIDSandboxIdentityOrder {
		identity := smileIDSandboxIdentities[key]
		out = append(out, SandboxOutcome{
			Key:    key,
			Label:  identity.label,
			Result: identity.result,
			Name:   identity.givenNames + " " + identity.lastName,
		})
	}
	return out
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

	// The person.
	Phone            string    `json:"phone,omitempty"`
	Location         string    `json:"location,omitempty"`
	AccountCreatedAt time.Time `json:"accountCreatedAt"`
	// LegalName is the name already verified on the account, if any.
	LegalName string `json:"legalName,omitempty"`
	// RecoveryCheck: the account was recovered and must prove it's the same
	// person, so the name on the ID must match LegalName.
	RecoveryCheck bool `json:"recoveryCheck,omitempty"`

	// The check. Source is "smile_id" or "manual_upload".
	Source string `json:"source"`
	// Reason is why it needs a person: Smile ID's result, or why it was held.
	Reason        string `json:"reason,omitempty"`
	SmileJobID    string `json:"smileJobId,omitempty"`
	VerifiedName  string `json:"verifiedName,omitempty"`
	DateOfBirth   string `json:"dateOfBirth,omitempty"`
	IDNumberLast4 string `json:"idNumberLast4,omitempty"`
	// Private photo keys for manual uploads; the handler turns them into
	// short-lived DocumentURL / SelfieURL links.
	DocumentKey string `json:"-"`
	SelfieKey   string `json:"-"`
	DocumentURL string `json:"documentUrl,omitempty"`
	SelfieURL   string `json:"selfieUrl,omitempty"`
	// Earlier checks by the same person.
	PreviousAttempts   int `json:"previousAttempts"`
	PreviousRejections int `json:"previousRejections"`
}

// ListPendingReviews returns each person whose latest check waits on a
// person (manual review) or on a Smile ID result that hasn't arrived,
// oldest first.
func (s *KYCService) ListPendingReviews(ctx context.Context) []PendingKYCReview {
	type pendingCheck struct {
		record             db.UserVerification
		previousAttempts   int
		previousRejections int
	}
	s.Mu.RLock()
	var pending []pendingCheck
	for _, list := range s.Verifications {
		if len(list) == 0 {
			continue
		}
		latest := list[len(list)-1]
		waiting := latest.Status == db.KYCManualReviewRequired ||
			(latest.Status == db.KYCPending && captureSubmitted(latest))
		if !waiting {
			continue
		}
		check := pendingCheck{record: *latest}
		for _, earlier := range list[:len(list)-1] {
			if strings.HasPrefix(earlier.ProviderRef, "reverify_") {
				continue
			}
			if earlier.Status == db.KYCPending && !captureSubmitted(earlier) {
				continue // a session the person never finished
			}
			check.previousAttempts++
			if earlier.Status == db.KYCRejected {
				check.previousRejections++
			}
		}
		pending = append(pending, check)
	}
	s.Mu.RUnlock()

	reviews := make([]PendingKYCReview, 0, len(pending))
	for _, check := range pending {
		v := check.record
		review := PendingKYCReview{
			ID: v.ID, UserID: v.UserID, Status: v.Status, SubmittedAt: v.CreatedAt,
			Reason:             v.RejectionReason,
			Source:             "smile_id",
			PreviousAttempts:   check.previousAttempts,
			PreviousRejections: check.previousRejections,
		}
		var meta struct {
			Provider      string `json:"provider"`
			IDType        string `json:"idType"`
			SmileJobID    string `json:"smileJobId"`
			VerifiedName  string `json:"verifiedName"`
			DateOfBirth   string `json:"dateOfBirth"`
			IDNumberLast4 string `json:"idNumberLast4"`
			DocumentKey   string `json:"documentKey"`
			SelfieKey     string `json:"selfieKey"`
		}
		if json.Unmarshal(v.Metadata, &meta) == nil {
			review.IDType = meta.IDType
			if label, ok := ManualIDTypes[meta.IDType]; ok {
				review.IDType = label
			}
			review.SmileJobID = meta.SmileJobID
			review.VerifiedName = meta.VerifiedName
			review.DateOfBirth = meta.DateOfBirth
			review.IDNumberLast4 = meta.IDNumberLast4
			if meta.Provider == "manual_review" {
				review.Source = "manual_upload"
				review.DocumentKey, review.SelfieKey = meta.DocumentKey, meta.SelfieKey
				if review.Reason == "" {
					review.Reason = "Smile ID couldn't be used, so the person uploaded their ID and a selfie."
				}
			}
		}
		if review.Reason == "" && v.Status == db.KYCPending {
			review.Reason = "Waiting for Smile ID's result."
		}
		if user, err := s.authService.GetUserByID(ctx, v.UserID); err == nil {
			s.authService.Mu.RLock()
			review.FullName = user.Name
			review.Email = user.Email
			review.Phone = user.Phone
			review.Location = user.Location
			review.AccountCreatedAt = user.CreatedAt
			review.LegalName = user.LegalName
			review.RecoveryCheck = user.RecoveryIdentityCheck
			s.authService.Mu.RUnlock()
		}
		reviews = append(reviews, review)
	}
	sort.Slice(reviews, func(i, j int) bool { return reviews[i].SubmittedAt.Before(reviews[j].SubmittedAt) })
	return reviews
}

// KYCReviewInput is an admin's decision on an identity check.
type KYCReviewInput struct {
	// ReviewerID is the staff member deciding. It's required, can't be the
	// person the check belongs to, and is recorded on the check.
	ReviewerID uuid.UUID
	Approve    bool
	// Reason is shown to the user when rejecting (required then).
	Reason string
	// LegalName, when approving, is the full name as printed on the ID. It
	// becomes the name payouts are matched against, so it's required then:
	// payouts must never rest on the name the person typed at sign-up.
	LegalName string
}

// Review decision errors.
var (
	ErrKYCRejectReasonRequired = errors.New("tell the person why: a reason is required to reject")
	ErrKYCReviewSuperseded     = errors.New("this person has submitted a newer check; review that one instead")
	ErrKYCLegalNameRequired    = errors.New("enter the legal name as printed on the ID to approve")
)

// AdminReviewDecision approves or rejects an identity check.
func (s *KYCService) AdminReviewDecision(ctx context.Context, reviewerID, verificationID uuid.UUID, approve bool, reason, legalName string) (*db.UserVerification, error) {
	return s.ReviewIdentityCheck(ctx, verificationID, KYCReviewInput{ReviewerID: reviewerID, Approve: approve, Reason: reason, LegalName: legalName})
}

// ReviewIdentityCheck records an admin's decision on the person's latest
// identity check and tells them the result.
func (s *KYCService) ReviewIdentityCheck(ctx context.Context, verificationID uuid.UUID, in KYCReviewInput) (*db.UserVerification, error) {
	if in.ReviewerID == uuid.Nil {
		return nil, errors.New("a decision must say who made it")
	}
	reason := strings.TrimSpace(in.Reason)
	if !in.Approve && len(reason) < 5 {
		return nil, ErrKYCRejectReasonRequired
	}
	legalName := strings.Join(strings.Fields(in.LegalName), " ")

	s.Mu.Lock()
	// Exact match only: a decision must never land on a different person's
	// verification because an ID was mistyped or stale.
	var target *db.UserVerification
	var latest bool
	for _, list := range s.Verifications {
		for i, v := range list {
			if v.ID == verificationID {
				target, latest = v, i == len(list)-1
				break
			}
		}
	}
	if target == nil {
		s.Mu.Unlock()
		return nil, errors.New("verification record not found")
	}
	if in.ReviewerID == target.UserID {
		s.Mu.Unlock()
		return nil, ErrOwnIdentityCheck
	}
	if !latest {
		s.Mu.Unlock()
		return nil, ErrKYCReviewSuperseded
	}
	if in.Approve && legalName == "" {
		s.Mu.Unlock()
		return nil, ErrKYCLegalNameRequired
	}

	user, err := s.authService.GetUserByID(ctx, target.UserID)
	if err != nil {
		s.Mu.Unlock()
		return nil, err
	}

	now := time.Now()
	s.authService.Mu.Lock()
	previous := user.KYCStatus
	if in.Approve {
		target.Status = db.KYCApproved
		target.RejectionReason = ""
		user.KYCStatus = db.KYCApproved
		// A person reviewed the identity, which settles a recovery re-check.
		user.RecoveryIdentityCheck = false
		if legalName != "" {
			user.LegalName = legalName
			user.LegalNameVerifiedAt = &now
			user.Name = displayName(legalName)
		}
	} else {
		target.Status = db.KYCRejected
		target.RejectionReason = reason
		user.KYCStatus = db.KYCRejected
	}
	target.UpdatedAt = now
	reviewer := in.ReviewerID
	target.ReviewedBy, target.ReviewedAt = &reviewer, &now
	user.UpdatedAt = now
	current, currentLegalName := user.KYCStatus, user.LegalName
	s.authService.Mu.Unlock()

	if in.Approve && legalName != "" {
		metadata := map[string]any{}
		_ = json.Unmarshal(target.Metadata, &metadata)
		metadata["verifiedName"] = legalName
		metadata["verifiedBy"] = "admin_review"
		if encoded, err := json.Marshal(metadata); err == nil {
			target.Metadata = encoded
		}
	}
	copied := *target
	s.Mu.Unlock()

	if current != previous {
		if in.Approve {
			s.events.emit(Event{Kind: EventIdentityApproved, UserID: user.ID, LegalName: currentLegalName})
		} else {
			s.events.emit(Event{Kind: EventIdentityRejected, UserID: user.ID, Reason: reason})
		}
	}
	return &copied, nil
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
var errSmileIDResultAlreadyRecorded = errors.New("Smile ID result already recorded")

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
	userID     uuid.UUID
	sessionID  string
	smileJobID string // set for v3 jobs
	docV       bool   // started as a Document Verification session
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
				SmileJobID         string `json:"smileJobId"`
				Product            string `json:"product"`
			}
			_ = json.Unmarshal(record.Metadata, &metadata)
			submittedAt, err := time.Parse(time.RFC3339, metadata.CaptureSubmittedAt)
			if err != nil {
				continue // capture never finished, so Smile ID has no job
			}
			if age := now.Sub(submittedAt); age < smileIDReconcileAfter || age > smileIDReconcileGiveUp {
				continue
			}
			jobs = append(jobs, pendingSmileIDJob{userID: userID, sessionID: record.ProviderRef, smileJobID: metadata.SmileJobID, docV: metadata.Product == smileIDProductDocV})
		}
	}
	s.Mu.RUnlock()

	updated := 0
	for _, job := range jobs {
		lookupCtx, cancel := context.WithTimeout(ctx, smileIDReconcileTimeout)
		status, reason, decided, err := s.lookupSmileIDResult(lookupCtx, job)
		cancel()
		if err != nil {
			log.Printf("[KYC] Smile ID status lookup for session %s: %v", job.sessionID, err)
			continue
		}
		if !decided {
			continue
		}
		// A status lookup carries no name, so a passed Document Verification
		// can't set the legal name payouts are matched against: staff look at it.
		if status == db.KYCApproved && job.docV {
			status = db.KYCManualReviewRequired
			reason = "The ID check passed but no name could be read from the ID."
		}
		if err := s.settleSmileIDResult(job.sessionID, job.userID, status, reason, "", nil); err != nil {
			if errors.Is(err, ErrSmileIDResultIgnored) {
				continue
			}
			log.Printf("[KYC] Could not record Smile ID result for session %s: %v", job.sessionID, err)
			continue
		}
		updated++
	}
	return updated
}

// lookupSmileIDResult asks Smile ID for a job's outcome: the v3 status
// endpoint when we know Smile ID's job id, otherwise the legacy v1 lookup.
func (s *KYCService) lookupSmileIDResult(ctx context.Context, job pendingSmileIDJob) (db.KYCStatus, string, bool, error) {
	if job.smileJobID != "" {
		result, err := s.smileIDClient.VerificationStatus(ctx, job.smileJobID)
		if err != nil || !result.Complete {
			return "", "", false, err
		}
		status, reason, known := smileIDV3Decision(result.Status, result.Message, result.Reason)
		log.Printf("[KYC] Smile ID status for session %s: %s %s", job.sessionID, sanitizeForLog(result.Status), sanitizeForLog(result.Reason))
		return status, reason, known, nil
	}
	result, err := s.smileIDClient.JobStatus(ctx, job.userID.String(), job.sessionID)
	if err != nil || !result.Complete || result.ResultCode == "" {
		return "", "", false, err
	}
	status, known := smileIDLegacyResultStatus(result.ResultCode)
	log.Printf("[KYC] Smile ID job status for session %s: %s %q", job.sessionID, result.ResultCode, result.ResultText)
	reason := ""
	if status != db.KYCApproved {
		reason = result.ResultText
	}
	return status, reason, known, nil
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

// smileIDV3Decision maps a v3 result (status clear / attention / block /
// error, plus a reason code) to a KYC status and a reason users can read.
// Only "clear" approves.
func smileIDV3Decision(status, message, reason string) (db.KYCStatus, string, bool) {
	text := smileIDReasonText(reason, message)
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "clear":
		return db.KYCApproved, "", true
	case "attention", "error":
		return db.KYCManualReviewRequired, text, true
	case "block":
		return db.KYCRejected, text, true
	}
	return "", "", false
}

// smileIDReasonText turns a v3 reason code into a short explanation.
func smileIDReasonText(reason, message string) string {
	switch strings.ToLower(strings.TrimSpace(reason)) {
	case "spoof_detected":
		return "The liveness check failed: the selfie may not be of a live person."
	case "face_verification_failed":
		return "Your selfie didn't match the photo on your ID."
	case "document_expired":
		return "The ID has expired. Use one that hasn't."
	case "document_copy_detected":
		return "The ID looks like a copy of a document. A person will check it."
	case "document_check_failed":
		return "The ID didn't pass Smile ID's document check."
	case "unsupported_document", "document_unclassifiable":
		return "We couldn't read that kind of ID. Try a passport, driver's licence or voter's card."
	case "invalid_id_number":
		return "We couldn't read the ID number. Try again with a clearer photo."
	case "content_policy_violated":
		return "The photo couldn't be used. Try again."
	case "identifier_not_found":
		return "We couldn't find that ID number. Check it and try again."
	case "high_risk", "account_locked_fraud":
		return "Smile ID flagged this verification as high risk."
	case "medium_risk":
		return "Smile ID flagged this verification for a manual check."
	case "image_unavailable_or_invalid":
		return "The photos couldn't be used. Try again in better light."
	case "service_unavailable":
		return "The ID authority was unavailable. Try again later."
	case "internal_error":
		return "Smile ID had a problem processing this verification. Try again later."
	case "age_requirement_not_met":
		return "You must be over the minimum age to sell on Scrowpoint."
	}
	if strings.TrimSpace(message) != "" {
		return strings.TrimSpace(message)
	}
	return strings.TrimSpace(reason)
}

// smileIDSandboxIdentity is one of Smile ID's sandbox test identities for
// Document Verification. The sandbox matches on given names, last name and email
// together, returns a fixed result for each, and rejects any other name.
// Source: docs.usesmileid.com, Testing in Sandbox.
type smileIDSandboxIdentity struct {
	givenNames, lastName, email string
	label, result               string
}

// SandboxOutcome is a test identity as offered on the verify page.
type SandboxOutcome struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Result string `json:"result"`
	Name   string `json:"name"`
}

var smileIDSandboxIdentities = map[string]smileIDSandboxIdentity{
	"clear":                   {"Amina Fatou", "Clearwater", "amina.clearwater@example.com", "Verified", "clear"},
	"attention":               {"Thandiwe Nomsa", "Fewflags", "thandiwe.fewflags@example.com", "Needs a manual check (medium risk)", "attention · medium_risk"},
	"document_copy":           {"Adaeze Nnamdi", "Xeroxley", "adaeze.xeroxley@example.com", "Needs a manual check (copy of an ID)", "attention · document_copy_detected"},
	"document_expired":        {"Tunde Bakare", "Oldfield", "tunde.oldfield@example.com", "Needs a manual check (expired ID)", "attention · document_expired"},
	"face_mismatch":           {"Obinna Chukwu", "Twinley", "obinna.twinley@example.com", "Rejected: selfie doesn't match the ID", "block · face_verification_failed"},
	"document_failed":         {"Ade Ogundimu", "Forgeman", "ade.forgeman@example.com", "Rejected: ID failed the document check", "block · document_check_failed"},
	"document_unsupported":    {"Olumide Fashola", "Oddpaper", "olumide.oddpaper@example.com", "Rejected: ID type not supported", "block · unsupported_document"},
	"underage":                {"Funke Adebayo", "Minorson", "funke.minorson@example.com", "Rejected: under the minimum age", "block · age_requirement_not_met"},
	"spoof":                   {"Taiwo Adeyemi", "Masquero", "taiwo.masquero@example.com", "Rejected: liveness check failed", "block · spoof_detected"},
	"high_risk":               {"Rashid Omar", "Dangerfield", "rashid.dangerfield@example.com", "Rejected: high risk", "block · high_risk"},
	"document_unclassifiable": {"Segun Olawale", "Puzzleton", "segun.puzzleton@example.com", "Error: ID couldn't be read", "error · document_unclassifiable"},
	"error":                   {"Kofi Mensah", "Blurton", "kofi.blurton@example.com", "Error: photo unusable", "error · image_unavailable_or_invalid"},
	"internal_error":          {"Chidinma Obi", "Glitchford", "chidinma.glitchford@example.com", "Error: Smile ID internal error", "error · internal_error"},
}

// smileIDSandboxIdentityOrder is the order the verify page lists them in.
var smileIDSandboxIdentityOrder = []string{
	"clear", "attention", "document_copy", "document_expired",
	"face_mismatch", "document_failed", "document_unsupported", "underage",
	"spoof", "high_risk", "document_unclassifiable", "error",
	"internal_error",
}

// sandboxTestIdentity returns the test identity for a session, only when
// talking to Smile ID's sandbox: the one the tester chose, else
// SMILE_ID_SANDBOX_OUTCOME, else the "clear" identity, since the sandbox
// rejects names that aren't test identities.
func sandboxTestIdentity(environment, chosen string) (smileIDSandboxIdentity, bool) {
	if environment != "sandbox" {
		return smileIDSandboxIdentity{}, false
	}
	for _, key := range []string{chosen, os.Getenv("SMILE_ID_SANDBOX_OUTCOME"), "clear"} {
		if identity, ok := smileIDSandboxIdentities[strings.ToLower(strings.TrimSpace(key))]; ok {
			return identity, true
		}
	}
	return smileIDSandboxIdentity{}, false
}

// SmileIDVerificationStatus is a v3 GET /v3/status/{job_id} result.
type SmileIDVerificationStatus struct {
	Complete bool
	Status   string
	Message  string
	Reason   string
}

// VerificationStatus looks up a v3 job by Smile ID's job id. Status 202
// means it's still processing.
func (c *SmileIDClient) VerificationStatus(ctx context.Context, smileJobID string) (*SmileIDVerificationStatus, error) {
	token, err := c.mintV3Token(ctx, nil)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.apiBaseURL+"/v3/status/"+url.PathEscape(smileJobID), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("smileid-token", token)
	req.Header.Set("smileid-partner-id", c.partnerID)
	req.Header.Set("User-Agent", smileIDUserAgent)
	res, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request Smile ID status: %w", err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read Smile ID status: %w", err)
	}
	if res.StatusCode == http.StatusAccepted {
		return &SmileIDVerificationStatus{}, nil
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Smile ID status failed (HTTP %d)", res.StatusCode)
	}
	var result struct {
		Status  string `json:"status"`
		Message string `json:"message"`
		Reason  string `json:"reason"`
	}
	if err := json.Unmarshal(body, &result); err != nil {
		return nil, fmt.Errorf("decode Smile ID status: %w", err)
	}
	complete := result.Status != "" && !strings.EqualFold(result.Status, "processing")
	return &SmileIDVerificationStatus{Complete: complete, Status: result.Status, Message: result.Message, Reason: result.Reason}, nil
}

// smileIDProductDocV is the Smile ID web SDK / token product for Document
// Verification: a photo of an ID document plus a selfie, compared to each
// other (docs.usesmileid.com, Web SDK, "document_verification").
const smileIDProductDocV = "document_verification"

// smileIDAcceptedProducts are the webhook products we handle. The two older
// names stay so results for sessions started before the switch aren't lost.
var smileIDAcceptedProducts = map[string]bool{
	smileIDProductDocV: true,
	"doc_verification": true,
	"biometric_kyc":    true,
}

// smileIDSupportedDocuments lists, per country, the ID document types we offer
// a seller. They are Smile ID's Document Verification types for Nigeria
// (docs.usesmileid.com/id-coverage/verify-with-document/africa). Company
// registration certificates and travel documents are left out: they aren't a
// person's ID.
var smileIDSupportedDocuments = map[string]map[string]bool{
	"NG": {"PASSPORT": true, "DRIVERS_LICENSE": true, "VOTER_ID": true, "IDENTITY_CARD": true, "RESIDENT_ID": true},
}

// DocumentVerificationIDTypes returns the ID document types a person can use
// for the automatic check in a country: Smile ID's supported documents for it,
// kept to the ones in smileIDSupportedDocuments. Smile ID's list is public and
// doesn't say what our account has switched on; if the account lacks Document
// Verification for the country, the web SDK reports NOT_PERMITTED and the
// seller is sent to the manual upload. Returns nil if the lookup fails or
// nothing usable comes back.
func (c *SmileIDClient) DocumentVerificationIDTypes(ctx context.Context, country string) []string {
	types, status := c.lookupDocumentVerificationIDTypes(ctx, country)
	if c.setAutoCheckStatus(status) {
		switch status {
		case AutoCheckNoUsableIDType:
			log.Printf("[KYC] ACTION NEEDED: Smile ID lists no usable ID document for %s. "+
				"Sellers are sent to manual ID upload until that changes", country)
		case AutoCheckLookupFailed:
			log.Printf("[KYC] WARNING: could not read Smile ID's supported documents for %s; "+
				"sellers are sent to manual ID upload until the lookup works", country)
		case AutoCheckAvailable:
			log.Printf("[KYC] Smile ID automatic ID check is available for %s", country)
		}
	}
	return types
}

func (c *SmileIDClient) lookupDocumentVerificationIDTypes(ctx context.Context, country string) ([]string, string) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		c.apiBaseURL+"/v3/services/supported_documents?country_code="+url.QueryEscape(country), nil)
	if err != nil {
		return nil, AutoCheckLookupFailed
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", smileIDUserAgent)
	res, err := c.httpClient.Do(req)
	if err != nil {
		return nil, AutoCheckLookupFailed
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		log.Printf("[KYC] Smile ID supported documents: HTTP %d", res.StatusCode)
		return nil, AutoCheckLookupFailed
	}
	var list struct {
		ValidDocuments []struct {
			Country struct {
				Code string `json:"code"`
			} `json:"country"`
			IDTypes []struct {
				Code string `json:"code"`
			} `json:"id_types"`
		} `json:"valid_documents"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&list); err != nil {
		return nil, AutoCheckLookupFailed
	}
	supported := smileIDSupportedDocuments[country]
	seen := map[string]bool{}
	var types []string
	for _, doc := range list.ValidDocuments {
		if doc.Country.Code != country {
			continue
		}
		for _, idType := range doc.IDTypes {
			if supported[idType.Code] && !seen[idType.Code] {
				seen[idType.Code] = true
				types = append(types, idType.Code)
			}
		}
	}
	if len(types) == 0 {
		return nil, AutoCheckNoUsableIDType
	}
	return types, AutoCheckAvailable
}

// smileIDFields is the subset of a v3 result's id_fields we keep.
type smileIDFields struct {
	FirstName   string `json:"first_name"`
	OtherNames  string `json:"other_names"`
	LastName    string `json:"last_name"`
	FullName    string `json:"full_name"`
	IDNumber    string `json:"id_number"`
	DateOfBirth string `json:"date_of_birth"`
	// IDType is the document type Document Verification read ("PASSPORT").
	IDType string `json:"id_type"`
}

// officialName builds the full name from the ID record, falling back to the
// name parts when full_name is missing.
func (f smileIDFields) officialName() string {
	if name := strings.Join(strings.Fields(f.FullName), " "); name != "" {
		return name
	}
	return strings.Join(strings.Fields(f.FirstName+" "+f.OtherNames+" "+f.LastName), " ")
}

// displayName tidies an all-caps ID record name ("ADEOLA FASHOLA") into
// "Adeola Fashola"; mixed-case names are kept as they are.
func displayName(name string) string {
	if name != strings.ToUpper(name) {
		return name
	}
	words := strings.Fields(strings.ToLower(name))
	for i, w := range words {
		parts := strings.Split(w, "-")
		for j, p := range parts {
			if p != "" {
				parts[j] = strings.ToUpper(p[:1]) + p[1:]
			}
		}
		words[i] = strings.Join(parts, "-")
	}
	return strings.Join(words, " ")
}

// recordVerifiedIdentity stores what Smile ID verified: the official name
// becomes the user's legal (and account) name, and the verification record
// keeps the date of birth, ID type and only the last 4 digits of the ID
// number. Full ID numbers and images stay with Smile ID.
func (s *KYCService) recordVerifiedIdentity(sessionID, idType string, fields smileIDFields) {
	name := fields.officialName()
	if name == "" {
		log.Printf("[KYC] Smile ID result for session %s had no name in id_fields", sessionID)
		return
	}
	now := time.Now()

	s.Mu.Lock()
	userID, ok := s.activeJobMap[sessionID]
	if ok {
		for _, record := range s.Verifications[userID] {
			if record.ProviderRef != sessionID {
				continue
			}
			metadata := map[string]any{}
			_ = json.Unmarshal(record.Metadata, &metadata)
			metadata["verifiedName"] = name
			if fields.DateOfBirth != "" {
				metadata["dateOfBirth"] = fields.DateOfBirth
			}
			if idType != "" {
				metadata["idType"] = idType
			}
			if hash := IdentityNameDOBHash(name, fields.DateOfBirth); hash != "" {
				metadata["nameDobHash"] = hash
			}
			if digits := strings.TrimSpace(fields.IDNumber); len(digits) >= 4 {
				metadata["idNumberLast4"] = digits[len(digits)-4:]
				metadata["idNumberHash"] = IdentityNumberHash(digits)
			}
			if encoded, err := json.Marshal(metadata); err == nil {
				record.Metadata = encoded
			}
			break
		}
	}
	s.Mu.Unlock()
	if !ok {
		return
	}

	if s.holdRecoveryRecheck(sessionID, name) {
		return
	}

	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	if user := s.authService.UsersByID[userID]; user != nil {
		user.LegalName = name
		user.LegalNameVerifiedAt = &now
		user.Name = displayName(name)
		user.UpdatedAt = now
	}
}

// ErrReverificationReasonRequired means an admin tried to reset KYC without
// saying why.
var ErrReverificationReasonRequired = errors.New("a reason is required to request re-verification")

// RequestReverification lets an admin send a user back through identity
// verification, e.g. after a legal name change or a wrong ID record. It unlocks
// the name until the user verifies again, and records who asked and why in the
// user's KYC history.
func (s *KYCService) RequestReverification(_ context.Context, adminID, userID uuid.UUID, reason string) (*db.UserVerification, error) {
	reason = strings.TrimSpace(reason)
	if len(reason) < 5 {
		return nil, ErrReverificationReasonRequired
	}
	if adminID == userID {
		return nil, ErrOwnReverify
	}
	now := time.Now()

	s.authService.Mu.Lock()
	user := s.authService.UsersByID[userID]
	if user == nil {
		s.authService.Mu.Unlock()
		return nil, errors.New("user not found")
	}
	previous := user.KYCStatus
	user.KYCStatus = db.KYCPending
	user.UpdatedAt = now
	s.authService.Mu.Unlock()

	metadata, _ := json.Marshal(map[string]any{
		"action":         "reverification_requested",
		"reason":         reason,
		"requestedBy":    adminID.String(),
		"previousStatus": string(previous),
	})
	record := &db.UserVerification{
		ID:          uuid.New(),
		UserID:      userID,
		ProviderRef: "reverify_" + uuid.NewString(),
		Status:      db.KYCPending,
		Metadata:    metadata,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	s.Mu.Lock()
	s.Verifications[userID] = append(s.Verifications[userID], record)
	s.Mu.Unlock()
	// The reason is staff text: it stays in the KYC history, never in logs.
	log.Printf("[KYC] Admin %s requested re-verification for user %s", adminID, userID)
	s.events.emit(Event{Kind: EventIdentityReverify, UserID: userID, Reason: reason})
	return record, nil
}

// holdRecoveryRecheck enforces the identity re-check after an account
// recovery. It returns true when it handled the result: a matching verified
// name keeps the existing legal name and clears the check; a different (or
// missing) name sends the verification to manual review instead of approving
// someone else's identity on this account.
func (s *KYCService) holdRecoveryRecheck(sessionID, verifiedName string) bool {
	s.Mu.Lock()
	userID, ok := s.activeJobMap[sessionID]
	s.Mu.Unlock()
	if !ok {
		return false
	}
	now := time.Now()
	s.authService.Mu.Lock()
	user := s.authService.UsersByID[userID]
	if user == nil || !user.RecoveryIdentityCheck {
		s.authService.Mu.Unlock()
		return false
	}
	if verifiedName != "" && NamesMatch(user.LegalName, verifiedName) {
		user.RecoveryIdentityCheck = false
		user.LegalNameVerifiedAt = &now
		user.UpdatedAt = now
		s.authService.Mu.Unlock()
		log.Printf("[KYC] Recovery identity re-check passed for user %s", userID)
		return true
	}
	user.KYCStatus = db.KYCManualReviewRequired
	user.UpdatedAt = now
	s.authService.Mu.Unlock()

	reason := "Account recovery: the verified name doesn't match the name on this account"
	if verifiedName == "" {
		reason = "Account recovery: the ID check returned no verified name to compare"
	}
	s.Mu.Lock()
	for _, record := range s.Verifications[userID] {
		if record.ProviderRef == sessionID {
			record.Status = db.KYCManualReviewRequired
			record.RejectionReason = reason
			record.UpdatedAt = now
		}
	}
	s.Mu.Unlock()
	log.Printf("[KYC] Recovery identity re-check for user %s needs manual review", userID)
	return true
}

// SmileIDAutoCheckStatus says whether the automatic ID check can start, for
// /health. It reflects the last session start, so it is "unknown" until then.
func (s *KYCService) SmileIDAutoCheckStatus() string {
	return s.smileIDClient.AutoCheckStatus()
}
