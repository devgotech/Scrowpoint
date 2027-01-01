package api

import (
	"net/http"
	"os"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/api/docs"
	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/services"
)

type Router struct {
	authHandler         *handlers.AuthHandler
	userHandler         *handlers.UserHandler
	kycHandler          *handlers.KYCHandler
	listingHandler      *handlers.ListingHandler
	orderHandler        *handlers.OrderHandler
	escrowHandler       *handlers.EscrowHandler
	paymentHandler      *handlers.PaymentHandler
	disputeHandler      *handlers.DisputeHandler
	adminHandler        *handlers.AdminHandler
	notificationHandler *handlers.NotificationHandler
	waitlistHandler     *handlers.WaitlistHandler
	supportHandler      *handlers.SupportHandler
	identityAdmin       *handlers.AdminIdentityHandler
	queueState          *handlers.AdminQueueStateHandler
	mediaHandler        *handlers.MediaHandler
	// healthDetails adds to /health, such as how saving is going.
	healthDetails func() map[string]interface{}
	// healthy says whether the server is fit to take traffic; nil means yes.
	healthy func() bool
	// buildCommit and buildBranch say which code is running (see SetBuildInfo).
	buildCommit    string
	buildBranch    string
	staffHandler   *handlers.StaffHandler
	rewardsHandler *handlers.RewardsHandler
	jwtMw          *middleware.AuthMiddleware
	// audit is the staff audit log; nil records nothing.
	audit services.AuditStore
	// emailWebhook takes the email provider's delivery reports.
	emailWebhook *handlers.EmailWebhookHandler
	// mediaJobs is how the media service gets video jobs.
	mediaJobs *handlers.MediaJobsHandler
	// couriers serves courier delivery through Scrowpoint (D6); without one
	// its routes answer 404 and the status says it's off.
	couriers *handlers.CourierHandler
}

// SetCourierHandler turns on the courier routes.
func (rt *Router) SetCourierHandler(h *handlers.CourierHandler) {
	rt.couriers = h
}

// SetMediaJobs turns on /api/internal/media-jobs for the media service.
func (rt *Router) SetMediaJobs(h *handlers.MediaJobsHandler) {
	rt.mediaJobs = h
}

// SetEmailWebhook turns on POST /api/email/webhooks/resend.
func (rt *Router) SetEmailWebhook(h *handlers.EmailWebhookHandler) {
	rt.emailWebhook = h
}

func NewRouter(
	authHandler *handlers.AuthHandler,
	userHandler *handlers.UserHandler,
	kycHandler *handlers.KYCHandler,
	listingHandler *handlers.ListingHandler,
	orderHandler *handlers.OrderHandler,
	escrowHandler *handlers.EscrowHandler,
	paymentHandler *handlers.PaymentHandler,
	disputeHandler *handlers.DisputeHandler,
	adminHandler *handlers.AdminHandler,
	notificationHandler *handlers.NotificationHandler,
	jwtMw *middleware.AuthMiddleware,
	mediaHandler *handlers.MediaHandler,
) *Router {
	if mediaHandler == nil {
		mediaHandler = handlers.NewMediaHandler()
	}
	if disputeHandler != nil {
		disputeHandler.SetMedia(mediaHandler)
	}
	if orderHandler != nil {
		orderHandler.SetMedia(mediaHandler)
	}
	if paymentHandler != nil {
		paymentHandler.SetMedia(mediaHandler)
	}
	if listingHandler != nil {
		listingHandler.SetMedia(mediaHandler)
	}
	return &Router{
		authHandler:         authHandler,
		userHandler:         userHandler,
		kycHandler:          kycHandler,
		listingHandler:      listingHandler,
		orderHandler:        orderHandler,
		escrowHandler:       escrowHandler,
		paymentHandler:      paymentHandler,
		disputeHandler:      disputeHandler,
		adminHandler:        adminHandler,
		notificationHandler: notificationHandler,
		waitlistHandler:     handlers.NewWaitlistHandler(services.NewWaitlistService()),
		supportHandler:      handlers.NewSupportHandler(services.NewSupportService()),
		mediaHandler:        mediaHandler,
		jwtMw:               jwtMw,
	}
}

// SetStaffHandler enables the admin-only staff management routes.
// SetHealthDetails adds the returned fields to /health.
func (rt *Router) SetHealthDetails(details func() map[string]interface{}) {
	rt.healthDetails = details
}

// SetHealthy makes /health answer 503 "replaced" while healthy returns false,
// so the host stops sending traffic here. Failing saves must not do this.
func (rt *Router) SetHealthy(healthy func() bool) {
	rt.healthy = healthy
}

// SetBuildInfo records the deployed commit and branch for /health. Values that
// fail sanitising are dropped, so nothing unexpected is ever published.
func (rt *Router) SetBuildInfo(commit, branch string) {
	rt.buildCommit = SanitizeCommit(commit)
	rt.buildBranch = SanitizeBranch(branch)
}

// SanitizeCommit returns commit if it is 1 to 40 hex characters, else "".
func SanitizeCommit(commit string) string {
	commit = strings.TrimSpace(commit)
	if commit == "" || len(commit) > 40 {
		return ""
	}
	for _, c := range commit {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F') {
			return ""
		}
	}
	return commit
}

// SanitizeBranch returns branch if it is 1 to 100 letters, digits or / . _ -,
// else "".
func SanitizeBranch(branch string) string {
	branch = strings.TrimSpace(branch)
	if branch == "" || len(branch) > 100 {
		return ""
	}
	for _, c := range branch {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '/' || c == '.' || c == '_' || c == '-') {
			return ""
		}
	}
	return branch
}

// BuildInfoFromEnv reads the commit and branch Render sets on every deploy
// (RENDER_GIT_COMMIT, RENDER_GIT_BRANCH); either is "" when unset or invalid.
func BuildInfoFromEnv() (commit, branch string) {
	return SanitizeCommit(os.Getenv("RENDER_GIT_COMMIT")), SanitizeBranch(os.Getenv("RENDER_GIT_BRANCH"))
}

func (rt *Router) SetStaffHandler(h *handlers.StaffHandler) {
	rt.staffHandler = h
}

// mfaPendingAllowedPaths are the only endpoints a sign-in waiting for its 2FA
// code may use: finish signing in, sign out, or recover a lost authenticator.
var mfaPendingAllowedPaths = map[string]bool{
	"/api/auth/login/2fa":       true,
	"/api/auth/logout":          true,
	"/api/auth/recovery":        true,
	"/api/auth/recovery/start":  true,
	"/api/auth/recovery/verify": true,
}

// RegisterIdentityAdmin enables the admin identity and payout-review endpoints.
// RegisterRewards adds the fee credit routes.
func (rt *Router) RegisterRewards(h *handlers.RewardsHandler) {
	rt.rewardsHandler = h
}

func (rt *Router) RegisterIdentityAdmin(h *handlers.AdminIdentityHandler) {
	rt.identityAdmin = h
}

// RegisterQueueState adds the cheap "did any staff queue change?" check the
// admin dashboard uses to update without reloading.
func (rt *Router) RegisterQueueState(h *handlers.AdminQueueStateHandler) {
	rt.queueState = h
}

func (rt *Router) RegisterExtendedHandlers(
	waitlistHandler *handlers.WaitlistHandler,
	supportHandler *handlers.SupportHandler,
) {
	if waitlistHandler != nil {
		rt.waitlistHandler = waitlistHandler
	}
	if supportHandler != nil {
		rt.supportHandler = supportHandler
	}
}

func (rt *Router) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path

	origin := r.Header.Get("Origin")
	allowedOriginConfig := os.Getenv("CORS_ALLOWED_ORIGIN")
	if allowedOriginConfig == "" {
		allowedOriginConfig = os.Getenv("ALLOWED_ORIGINS")
	}

	var allowedOrigin string
	if allowedOriginConfig != "" {
		origins := strings.Split(allowedOriginConfig, ",")
		matched := false
		for _, o := range origins {
			o = strings.TrimSpace(o)
			if o == origin || o == "*" {
				allowedOrigin = origin
				matched = true
				break
			}
		}
		if !matched && len(origins) > 0 {
			allowedOrigin = strings.TrimSpace(origins[0])
		}
	} else {
		if os.Getenv("ENV") == "production" {
			allowedOrigin = "https://scrowpoint.com"
		} else if origin != "" {
			allowedOrigin = origin
		} else {
			allowedOrigin = "*"
		}
	}

	w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Scrowpoint-Client, x-paystack-signature, Response-Signature, Response-Timestamp")
	// Credentials are only ever allowed for one exact origin, never "*"
	// (browsers refuse that pair). The answer depends on the Origin header,
	// so caches must key on it. A cross-origin GET with cookies (the
	// notifications EventSource) needs no preflight.
	if allowedOrigin == "*" {
		w.Header().Del("Access-Control-Allow-Credentials")
	} else {
		w.Header().Set("Access-Control-Allow-Credentials", "true")
	}
	w.Header().Add("Vary", "Origin")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("X-XSS-Protection", "1; mode=block")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	// API docs (public, read-only): Swagger UI at /docs, the spec at
	// /openapi.json and /openapi.yaml. The spec is public data, so it is
	// served to any origin without credentials.
	if docs.IsDocsPath(path) && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
		w.Header().Del("Access-Control-Allow-Credentials")
		docs.Handler(w, r)
		return
	}

	// Health Probes & Root
	if path == "/health" || path == "/api/health" || path == "/" {
		paystackSecret := os.Getenv("PAYSTACK_SECRET_KEY")
		paystackMode := "not_configured"
		if strings.Contains(strings.ToLower(paystackSecret), "mock") {
			paystackMode = "mock"
		} else if strings.HasPrefix(paystackSecret, "sk_live_") {
			paystackMode = "live"
		} else if strings.HasPrefix(paystackSecret, "sk_test_") {
			paystackMode = "test"
		} else if paystackSecret != "" {
			paystackMode = "configured"
		}

		health := map[string]interface{}{
			"status":  "healthy",
			"service": "scrowpoint-core-backend",
			"version": "1.0.0",
			"paystack": map[string]interface{}{
				"configured": paystackSecret != "" && paystackMode != "mock",
				"mode":       paystackMode,
			},
		}
		if rt.buildCommit != "" {
			short := rt.buildCommit
			if len(short) > 7 {
				short = short[:7]
			}
			health["commit"] = short
		}
		if rt.buildBranch != "" {
			health["branch"] = rt.buildBranch
		}
		if rt.healthDetails != nil {
			for key, value := range rt.healthDetails() {
				health[key] = value
			}
		}
		// 200 even when saves are failing: a failing probe gets the server
		// restarted, losing unsaved state. Monitoring reads the details instead.
		// Only a replaced server (it holds nothing worth keeping) answers 503.
		code := http.StatusOK
		if rt.healthy != nil && !rt.healthy() {
			code = http.StatusServiceUnavailable
			health["status"] = "replaced"
		}
		handlers.JSONSuccess(w, code, health)
		return
	}

	// Configuration
	if path == "/api/config" && r.Method == http.MethodGet {
		handlers.JSONSuccess(w, http.StatusOK, map[string]interface{}{
			"categories":     []string{"smartphone", "laptop", "tablet", "other"},
			"conditions":     []string{"mint", "good", "fair", "salvage"},
			"platformFeePct": 2.5,
			"feeTiers": map[string]interface{}{
				"tier1": map[string]interface{}{"threshold": 150000, "rate": 5.0},
				"tier2": map[string]interface{}{"threshold": 750000, "rate": 2.5},
				"tier3": map[string]interface{}{"threshold": "above", "rate": 1.5},
			},
		})
		return
	}

	// Public Routes
	if path == "/api/auth/signup" || path == "/api/auth/register" {
		rt.authHandler.SignUp(w, r)
		return
	}
	if path == "/api/auth/mediator-invitations/accept" {
		rt.authHandler.AcceptMediatorInvitation(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/auth/staff-invites/") {
		token := strings.TrimPrefix(path, "/api/auth/staff-invites/")
		if token == "" || strings.Contains(token, "/") {
			handlers.JSONError(w, http.StatusNotFound, "Not found")
			return
		}
		rt.authHandler.LookupStaffInvitation(w, r, token)
		return
	}
	if path == "/api/auth/login" {
		rt.authHandler.Login(w, r)
		return
	}
	if path == "/api/auth/oauth/google/config" {
		rt.authHandler.GoogleConfig(w, r)
		return
	}
	if path == "/api/auth/oauth/google" {
		rt.authHandler.OAuth(w, r)
		return
	}
	if path == "/api/auth/oauth/facebook/config" {
		rt.authHandler.FacebookConfig(w, r)
		return
	}
	if path == "/api/auth/oauth/facebook" {
		rt.authHandler.FacebookOAuth(w, r)
		return
	}
	// Unverified preset-account sign-in for local demos. It trusts whatever
	// email the client sends, so it must never be reachable in production.
	if strings.HasPrefix(path, "/api/auth/oauth/preview/") {
		if os.Getenv("ENV") == "production" {
			handlers.JSONError(w, http.StatusNotFound, "Not found")
			return
		}
		rt.authHandler.PreviewOAuth(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/auth/oauth/") {
		handlers.JSONError(w, http.StatusNotFound, "OAuth provider is not available")
		return
	}
	if path == "/api/auth/kyc-handoff/redeem" {
		rt.authHandler.RedeemKYCHandoff(w, r)
		return
	}
	if path == "/api/auth/request-password-reset" {
		rt.authHandler.RequestPasswordReset(w, r)
		return
	}
	if path == "/api/auth/reset-password" {
		rt.authHandler.ResetPassword(w, r)
		return
	}

	// Founding Cohort 01 Waitlist & Referral Queue
	if path == "/api/waitlist" {
		rt.waitlistHandler.HandleWaitlist(w, r)
		return
	}
	if path == "/api/waitlist/status" {
		rt.waitlistHandler.GetWaitlistStatus(w, r)
		return
	}

	// Customer support chat. Guests can use it; a signed-in customer's ticket
	// takes its name and email from their account.
	if path == "/api/support/messages" {
		rt.supportHandler.HandleSupportMessages(w, r, rt.supportViewer(r))
		return
	}
	if path == "/api/support/conversations" {
		rt.supportHandler.ListConversations(w, r, rt.supportViewer(r))
		return
	}
	if path == "/api/support/tickets" {
		rt.supportHandler.CreateSupportTicket(w, r, rt.supportViewer(r))
		return
	}
	if path == "/api/support/conversation/end" {
		rt.supportHandler.EndConversation(w, r, rt.supportViewer(r))
		return
	}
	if path == "/api/support/rating" {
		rt.supportHandler.RateConversation(w, r, rt.supportViewer(r))
		return
	}

	// Automated IMEI / Serial Number Blacklist & Duplicate Lookup
	if path == "/api/listings/verify-imei" {
		rt.listingHandler.VerifyIMEI(w, r)
		return
	}

	// Nigerian Bank Account Name Enquiry / NUBAN Resolution. Anonymous calls get a
	// plain lookup; signed-in calls (Bearer header or session cookie) go through
	// the authenticated route, which also matches the name to the verified legal name.
	if path == "/api/payments/paystack/resolve-account" && !hasSessionCredentials(r) {
		rt.paymentHandler.ResolveBankAccount(w, r, uuid.Nil)
		return
	}

	if strings.HasPrefix(path, "/api/sellers/") && strings.HasSuffix(path, "/reviews") {
		rt.orderHandler.SellerReviews(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/users/") && strings.HasSuffix(path, "/public-profile") {
		rt.userHandler.GetPublicProfile(w, r)
		return
	}
	if path == "/api/couriers/status" {
		rt.couriers.Status(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/couriers/webhooks/") {
		rt.couriers.Webhook(w, r, strings.TrimPrefix(path, "/api/couriers/webhooks/"))
		return
	}
	if path == "/api/payments/paystack/webhook" || path == "/api/payments/webhook" {
		rt.paymentHandler.PaystackWebhook(w, r)
		return
	}
	if path == "/api/email/webhooks/resend" {
		if rt.emailWebhook == nil {
			handlers.JSONError(w, http.StatusServiceUnavailable, "Email delivery reports are not set up")
			return
		}
		rt.emailWebhook.Handle(w, r)
		return
	}
	if strings.HasPrefix(path, "/api/internal/media-jobs/") {
		if rt.mediaJobs == nil {
			handlers.JSONError(w, http.StatusServiceUnavailable, "Video processing isn't set up on this server")
			return
		}
		rt.mediaJobs.Handle(w, r)
		return
	}
	if path == "/api/kyc/smile/webhook" {
		rt.kycHandler.SmileIDWebhook(w, r)
		return
	}
	if path == "/api/listings" && r.Method == http.MethodGet && r.URL.Query().Get("role") != "seller" {
		rt.listingHandler.HandleListings(w, r, [16]byte{})
		return
	}

	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) == 3 && parts[0] == "api" && parts[1] == "listings" && r.Method == http.MethodGet {
		if _, err := uuid.Parse(parts[2]); err == nil {
			rt.listingHandler.HandleSingleListing(w, r, [16]byte{})
			return
		}
	}

	// Escrow room trade chat without any sign-in: only for local development
	// previews (ENV=development). Signed-in calls (Bearer or session cookie) go
	// through the authenticated route, which limits a real order's chat to its
	// buyer, seller and staff.
	if len(parts) == 4 && parts[0] == "api" && parts[1] == "orders" && parts[3] == "messages" && !hasSessionCredentials(r) {
		if os.Getenv("ENV") == "development" {
			rt.orderHandler.HandleOrderMessages(w, r, uuid.Nil)
			return
		}
		handlers.JSONError(w, http.StatusUnauthorized, "Authentication required to access order trade chat")
		return
	}

	// Authenticated Routes
	rt.jwtMw.Authenticate(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, err := middleware.GetUserClaims(r.Context())
		if err != nil {
			handlers.JSONError(w, http.StatusUnauthorized, "Unauthorized")
			return
		}

		userID := claims.UserID

		// Phone handoff sessions may only do identity verification.
		if rt.authHandler.IsKYCOnlySession(claims.SessionID) && !kycHandoffAllowedPaths[path] {
			handlers.JSONError(w, http.StatusForbidden, "This session can only be used for identity verification")
			return
		}
		// A sign-in waiting for its 2FA code can only finish that step.
		if rt.authHandler.IsMFAPendingSession(claims.SessionID) && !mfaPendingAllowedPaths[path] {
			handlers.JSONError(w, http.StatusUnauthorized, "Finish signing in with your authenticator code")
			return
		}

		switch {
		case path == "/api/kyc/handoff":
			rt.authHandler.CreateKYCHandoff(w, r, userID, claims.SessionID)
		case path == "/api/media/presign" && r.Method == http.MethodPost:
			rt.mediaHandler.PresignUpload(w, r, userID)
		case path == "/api/media/complete" && r.Method == http.MethodPost:
			rt.mediaHandler.CompleteUpload(w, r, userID)
		case path == "/api/auth/me" || path == "/api/users/me":
			rt.authHandler.GetCurrentUser(w, r, userID)
		case path == "/api/auth/logout":
			rt.authHandler.Logout(w, r, claims.SessionID)
		case path == "/api/auth/resend-verification":
			rt.authHandler.ResendVerification(w, r, userID)
		case path == "/api/auth/verify-email":
			rt.authHandler.VerifyEmail(w, r, userID)
		case path == "/api/auth/set-password/code":
			rt.authHandler.SetPasswordCode(w, r, userID)
		case path == "/api/auth/set-password":
			rt.authHandler.SetPassword(w, r, userID, claims.SessionID)
		case path == "/api/auth/change-password":
			rt.authHandler.ChangePassword(w, r, userID, claims.SessionID)
		case path == "/api/auth/login/2fa":
			rt.authHandler.CompleteMFALogin(w, r, claims.SessionID)
		case path == "/api/auth/recovery":
			rt.authHandler.AccountRecoveryStatus(w, r, claims.SessionID)
		case path == "/api/auth/recovery/start":
			rt.authHandler.StartAccountRecovery(w, r, claims.SessionID)
		case path == "/api/auth/recovery/verify":
			rt.authHandler.VerifyAccountRecovery(w, r, claims.SessionID)
		case path == "/api/auth/2fa/setup":
			rt.authHandler.TwoFactorSetup(w, r, userID)
		case path == "/api/auth/2fa/enable":
			rt.authHandler.TwoFactorEnable(w, r, userID)
		case path == "/api/auth/2fa/disable":
			rt.authHandler.TwoFactorDisable(w, r, userID)
		case path == "/api/auth/security":
			rt.authHandler.UpdateSecuritySettings(w, r, userID)
		case path == "/api/auth/email/change":
			rt.authHandler.RequestEmailChange(w, r, userID)
		case path == "/api/auth/email/change/confirm":
			rt.authHandler.ConfirmEmailChange(w, r, userID)
		case path == "/api/users/me/payout-accounts":
			w, recordAudit := rt.auditRequest(w, r, parts, userID, claims.Role)
			rt.paymentHandler.AddPayoutAccount(w, r, userID)
			recordAudit()
		case path == "/api/users/me/business":
			rt.paymentHandler.Business(w, r, userID)
		case path == "/api/auth/link/google":
			rt.authHandler.GoogleLink(w, r, userID)
		case path == "/api/auth/unlink/google":
			rt.authHandler.UnlinkGoogle(w, r, userID)
		case path == "/api/auth/sessions":
			rt.authHandler.ListSessions(w, r, userID, claims.SessionID)
		case path == "/api/auth/sessions/revoke-others":
			rt.authHandler.EndOtherSessions(w, r, userID, claims.SessionID)
		case strings.HasPrefix(path, "/api/auth/sessions/"):
			rt.authHandler.EndSession(w, r, userID, claims.SessionID)

		case path == "/api/referrals/me" && rt.waitlistHandler != nil:
			rt.waitlistHandler.ReferralStatus(w, r, userID)
		case path == "/api/referrals/claim" && rt.waitlistHandler != nil:
			rt.waitlistHandler.ClaimReferral(w, r, userID)
		case path == "/api/credits/me" && rt.rewardsHandler != nil:
			rt.rewardsHandler.MyCredit(w, r, userID)

		case path == "/api/users/me/profile":
			rt.userHandler.UpdateProfile(w, r, userID)
		case path == "/api/users/me/avatar":
			rt.userHandler.UpdateAvatar(w, r, userID)
		case path == "/api/users/me/saved-listings":
			rt.listingHandler.GetSavedListings(w, r, userID)
		case path == "/api/users/me/deletion":
			rt.authHandler.AccountDeletion(w, r, userID)
		case path == "/api/users/me/deletion/confirm":
			rt.authHandler.ConfirmAccountDeletion(w, r, userID)

		case path == "/api/users/me/pickup-address":
			rt.couriers.PickupAddress(w, r, userID)
		case path == "/api/users/me/payment-methods":
			rt.paymentHandler.HandlePaymentMethods(w, r, userID)
		case len(parts) >= 5 && parts[1] == "users" && parts[2] == "me" && parts[3] == "payment-methods":
			// Payout account changes go in the audit log (payoutAccountAuditSpec).
			w, recordAudit := rt.auditRequest(w, r, parts, userID, claims.Role)
			rt.paymentHandler.HandleSinglePaymentMethod(w, r, userID)
			recordAudit()

		case path == services.NotificationStreamPath && r.Method == http.MethodGet:
			// Live bell (Server-Sent Events). Bypasses the save-after-request
			// buffer in services.PersistingHandler; see IsNotificationStream.
			rt.notificationHandler.Stream(w, r, userID)
		case path == "/api/notifications" && r.Method == http.MethodGet:
			rt.notificationHandler.ListNotifications(w, r, userID)
		case path == "/api/notifications/mark-all-read" && r.Method == http.MethodPut:
			rt.notificationHandler.MarkAllAsRead(w, r, userID)
		case len(parts) == 4 && parts[1] == "notifications" && parts[3] == "read" && r.Method == http.MethodPut:
			rt.notificationHandler.MarkAsRead(w, r, userID)

		case path == "/api/kyc/smile/submitted":
			rt.kycHandler.SmileIDCaptureSubmitted(w, r, userID)
		case path == "/api/kyc/smile/session":
			rt.kycHandler.StartSmileIDSession(w, r, userID)
		case path == "/api/kyc/submit" || path == "/api/kyc/verify":
			rt.kycHandler.SubmitKYC(w, r, userID)
		case path == "/api/kyc/status":
			rt.kycHandler.GetStatus(w, r, userID)
		case path == "/api/kyc/history":
			rt.kycHandler.GetHistory(w, r, userID)

		case path == "/api/reports" && r.Method == http.MethodPost:
			rt.adminHandler.CreateReport(w, r, userID)

		case path == "/api/listings/draft":
			rt.listingHandler.HandleDraft(w, r, userID)
		case path == "/api/listings/draft/imei-photo":
			rt.listingHandler.HandleDraftImeiPhoto(w, r, userID)
		case path == "/api/listings/draft/media":
			rt.listingHandler.UploadDraftMedia(w, r, userID)
		case strings.HasPrefix(path, "/api/listings/draft/media/reorder"):
			rt.listingHandler.ReorderDraftMedia(w, r, userID)
		case strings.HasPrefix(path, "/api/listings/draft/media/"):
			rt.listingHandler.DeleteDraftMedia(w, r, userID)
		case path == "/api/listings" && r.Method == http.MethodPost:
			rt.listingHandler.HandleListings(w, r, userID)
		case path == "/api/listings/my-listings" || (path == "/api/listings" && r.Method == http.MethodGet && r.URL.Query().Get("role") == "seller"):
			rt.listingHandler.HandleListings(w, r, userID)
		case len(parts) == 4 && parts[1] == "listings" && (parts[3] == "publish" || parts[3] == "save"):
			if parts[3] == "publish" {
				rt.listingHandler.HandleListings(w, r, userID)
			} else {
				rt.listingHandler.HandleSaveListing(w, r, userID)
			}
		case len(parts) == 4 && parts[1] == "listings" && parts[3] == "imei-photo":
			rt.listingHandler.GetListingImeiPhoto(w, r, userID)
		case len(parts) == 4 && parts[1] == "listings" && parts[3] == "video":
			rt.listingHandler.HandleListingVideo(w, r, userID)
		case len(parts) == 4 && parts[1] == "listings" && (parts[3] == "unpublish" || parts[3] == "relist"):
			rt.listingHandler.HandleListingVisibility(w, r, userID)
		case len(parts) == 3 && parts[1] == "listings" && (r.Method == http.MethodPut || r.Method == http.MethodDelete):
			rt.listingHandler.HandleSingleListing(w, r, userID)

		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "cancel":
			rt.paymentHandler.CancelOrder(w, r, userID, parts[2])
		case (len(parts) == 4 || len(parts) == 5) && parts[1] == "orders" && parts[3] == "cancel-request":
			action := ""
			if len(parts) == 5 {
				action = parts[4]
			}
			rt.escrowHandler.CancelRequest(w, r, userID, parts[2], action)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "seller-cancel":
			rt.escrowHandler.SellerCancel(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "ship-extension":
			rt.escrowHandler.RequestShipExtension(w, r, userID, parts[2])
		case len(parts) == 5 && parts[1] == "orders" && parts[3] == "ship-extension" && parts[4] == "answer":
			rt.escrowHandler.AnswerShipExtension(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "ship-cancel":
			rt.escrowHandler.ShipCancel(w, r, userID, parts[2])
		case len(parts) == 5 && parts[1] == "orders" && parts[3] == "ship-cancel" && parts[4] == "object":
			rt.escrowHandler.ObjectToShipCancel(w, r, userID, parts[2])
		case len(parts) == 5 && parts[1] == "orders" && parts[3] == "ship-cancel" && parts[4] == "keep":
			rt.escrowHandler.KeepShipCancelledOrder(w, r, userID, parts[2])
		case len(parts) == 5 && parts[1] == "orders" && parts[3] == "ship-cancel" && parts[4] == "dispute":
			rt.disputeHandler.DisputeShipProof(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "refund":
			rt.paymentHandler.OrderRefund(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "listings" && parts[3] == "courier-quotes":
			rt.couriers.Quote(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "courier":
			rt.couriers.OrderCourier(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "delivery-address":
			rt.orderHandler.GetDeliveryAddress(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "quote":
			rt.orderHandler.GetOrderQuote(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "tracking":
			rt.orderHandler.GetOrderTracking(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "confirm-receipt":
			rt.orderHandler.ConfirmReceipt(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "received":
			rt.escrowHandler.MarkReceived(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "release":
			rt.escrowHandler.ReleasePayment(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "imei-photo":
			rt.disputeHandler.GetOrderImeiPhoto(w, r, userID, claims.Role)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "device-check":
			rt.disputeHandler.GetDeviceCheck(w, r, userID, claims.Role)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "ship":
			rt.escrowHandler.MarkShipped(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "dispatch":
			rt.orderHandler.GetOrderDetail(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "receipt":
			rt.orderHandler.GetReceipt(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "review":
			rt.orderHandler.HandleOrderReview(w, r, userID)
		case len(parts) == 5 && parts[1] == "orders" && parts[3] == "review" && parts[4] == "reply":
			rt.orderHandler.ReplyToReview(w, r, userID)
		case len(parts) == 4 && parts[1] == "orders" && parts[3] == "messages":
			rt.orderHandler.HandleOrderMessages(w, r, userID)
		case path == "/api/orders" && r.Method == http.MethodPost:
			rt.orderHandler.CreateOrder(w, r, userID)
		case path == "/api/orders" && r.Method == http.MethodGet:
			rt.orderHandler.ListOrders(w, r, userID)
		case len(parts) == 3 && parts[1] == "orders" && r.Method == http.MethodGet:
			rt.orderHandler.GetOrderDetail(w, r, userID)

		// There is deliberately no route that marks an order paid: only a
		// verified Paystack payment (the webhook, or Paystack's own answer
		// to /api/payments/paystack/verify) funds escrow.
		case (len(parts) == 4 && parts[1] == "escrow" && parts[3] == "status") || (len(parts) == 4 && parts[1] == "escrow" && parts[2] == "orders"):
			rt.escrowHandler.GetStatus(w, r, userID)
		case len(parts) == 4 && parts[1] == "escrow" && parts[3] == "ledger":
			rt.escrowHandler.GetLedger(w, r, userID)

		case path == "/api/payments/paystack/initialize" || path == "/api/payments/initialize":
			rt.paymentHandler.InitializePaystack(w, r, userID)
		case path == "/api/payments/paystack/verify":
			rt.paymentHandler.VerifyPaystack(w, r, userID)
		case path == "/api/payments/paystack/resolve-account":
			rt.paymentHandler.ResolveBankAccount(w, r, userID)
		case path == "/api/seller/strikes":
			rt.escrowHandler.MyStrikes(w, r, userID)
		case path == "/api/seller/earnings-summary":
			rt.paymentHandler.GetEarningsSummary(w, r, userID)
		case path == "/api/payouts" && r.Method == http.MethodPost:
			rt.paymentHandler.RequestPayout(w, r, userID)
		case path == "/api/payouts" && r.Method == http.MethodGet:
			rt.paymentHandler.GetPayouts(w, r, userID)
		case path == "/api/payouts/statement":
			rt.paymentHandler.DownloadStatement(w, r, userID)
		case path == "/api/payouts/statement/email":
			rt.paymentHandler.EmailStatement(w, r, userID)

		case path == "/api/disputes" && r.Method == http.MethodPost:
			rt.disputeHandler.OpenDispute(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "timeline":
			rt.disputeHandler.GetTimeline(w, r, userID, claims.Role)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "evidence":
			rt.disputeHandler.SubmitEvidence(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "submit":
			rt.disputeHandler.FinalizeEvidence(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "respond":
			rt.disputeHandler.Respond(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "return-label":
			rt.disputeHandler.GetReturnLabel(w, r, userID, claims.Role)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "offer":
			rt.disputeHandler.Offer(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "offer-answer":
			rt.disputeHandler.AnswerOffer(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "return-cost":
			rt.paymentHandler.ReturnCost(w, r, userID, parts[2])
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "return-address":
			rt.disputeHandler.ReturnAddress(w, r, userID, claims.Role)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "return-shipped":
			rt.disputeHandler.MarkReturnShipped(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && (parts[3] == "confirm-return" || parts[3] == "check-return"):
			rt.disputeHandler.ConfirmReturn(w, r, userID)
		case len(parts) == 4 && parts[1] == "disputes" && parts[3] == "appeal":
			rt.disputeHandler.SubmitAppeal(w, r, userID)
		case len(parts) == 3 && parts[1] == "disputes" && r.Method == http.MethodGet:
			rt.disputeHandler.GetDispute(w, r, userID, claims.Role)

		case strings.HasPrefix(path, "/api/admin/"):
			middleware.RequirePermission(adminRoutePermission(path, r.Method, parts))(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w, recordAudit := rt.auditRequest(w, r, parts, userID, claims.Role)
				defer recordAudit()
				switch {
				case path == "/api/admin/audit":
					handlers.NewAuditHandler(rt.audit).List(w, r)
				case rt.identityAdmin != nil && path == "/api/admin/email-suppressions/remove" && r.Method == http.MethodPost:
					rt.identityAdmin.UnblockEmail(w, r)
				case path == "/api/admin/mediators/invitations" || path == "/api/admin/staff/invitations":
					rt.authHandler.CreateMediatorInvitation(w, r, userID)
				case rt.staffHandler != nil && path == "/api/admin/staff":
					rt.staffHandler.ListStaff(w, r)
				case rt.staffHandler != nil && path == "/api/admin/staff/invitations/revoke":
					rt.staffHandler.RevokeInvitation(w, r)
				case rt.staffHandler != nil && len(parts) == 5 && parts[2] == "staff" && parts[4] == "deactivate":
					rt.staffHandler.SetActive(w, r, userID, false)
				case rt.staffHandler != nil && len(parts) == 5 && parts[2] == "staff" && parts[4] == "reactivate":
					rt.staffHandler.SetActive(w, r, userID, true)
				case rt.staffHandler != nil && len(parts) == 5 && parts[2] == "staff" && parts[4] == "ruling-limit":
					rt.staffHandler.SetRulingLimit(w, r)
				case rt.staffHandler != nil && len(parts) == 5 && parts[2] == "staff" && parts[4] == "role":
					rt.staffHandler.SetRole(w, r, userID)
				case rt.staffHandler != nil && path == "/api/admin/mediators" && r.Method == http.MethodGet:
					rt.staffHandler.ListAssignable(w, r)
				case rt.queueState != nil && path == "/api/admin/queue-state":
					rt.queueState.Get(w, r, userID, claims.Role, middleware.HasPermission(claims.Role, middleware.PermAdmin))
				case path == "/api/admin/summary":
					rt.adminHandler.GetSummary(w, r)
				case path == "/api/admin/metrics":
					rt.adminHandler.GetMetrics(w, r)
				case path == "/api/admin/support/tickets":
					rt.supportHandler.ListTickets(w, r)
				case len(parts) == 5 && parts[2] == "support" && parts[3] == "tickets":
					rt.supportHandler.GetTicket(w, r, parts[4])
				case len(parts) == 6 && parts[2] == "support" && parts[3] == "tickets" && parts[5] == "reply":
					rt.supportHandler.ReplyToTicket(w, r, parts[4], userID, rt.staffName(r, userID))
				case len(parts) == 6 && parts[2] == "support" && parts[3] == "tickets" && parts[5] == "status":
					rt.supportHandler.SetTicketStatus(w, r, parts[4], userID, rt.staffName(r, userID))
				case len(parts) == 6 && parts[2] == "support" && parts[3] == "tickets" && parts[5] == "assign":
					rt.supportHandler.AssignTicket(w, r, parts[4], userID, rt.staffName(r, userID))
				case path == "/api/admin/support/ratings":
					rt.supportHandler.Ratings(w, r, userID, middleware.HasPermission(claims.Role, middleware.PermAdmin))
				case path == "/api/admin/disputes" && r.Method == http.MethodGet:
					rt.adminHandler.ListDisputes(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "assign":
					rt.adminHandler.AssignDispute(w, r, userID)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "claim":
					rt.adminHandler.ClaimDispute(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "evidence" && r.Method == http.MethodGet:
					rt.adminHandler.GetDisputeEvidence(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "verdict":
					rt.adminHandler.IssueVerdict(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "suggest-offer":
					rt.adminHandler.SuggestOffer(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "ask-for-more":
					rt.adminHandler.AskForMore(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "escalate":
					rt.adminHandler.Escalate(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "review-ruling":
					rt.adminHandler.ReviewRuling(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "extend-return-address":
					rt.adminHandler.ExtendReturnAddress(w, r, userID, claims.Role)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "appeals" && parts[4] == "decide":
					rt.adminHandler.DecideAppeal(w, r, userID, claims.Role)
				case path == "/api/admin/reports" && r.Method == http.MethodGet:
					rt.adminHandler.ListReports(w, r)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "reports" && (parts[4] == "resolve" || parts[4] == "dismiss") && r.Method == http.MethodPost:
					rt.adminHandler.ResolveReport(w, r, userID, parts[3], parts[4] == "dismiss")
				case path == "/api/admin/users" && r.Method == http.MethodGet:
					rt.adminHandler.ListUsers(w, r)
				case len(parts) == 4 && parts[1] == "admin" && parts[2] == "users" && r.Method == http.MethodGet:
					rt.adminHandler.GetUser(w, r, parts[3])
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "suspend" && r.Method == http.MethodPost:
					rt.adminHandler.SuspendUser(w, r, userID, parts[3])
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "reinstate" && r.Method == http.MethodPost:
					rt.adminHandler.ReinstateUser(w, r, userID, parts[3])
				case len(parts) == 6 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "kyc" && parts[5] == "reverify":
					rt.kycHandler.AdminRequestReverification(w, r, userID)
				case len(parts) == 5 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "strikes":
					rt.escrowHandler.AdminStrikes(w, r, parts[3])
				case len(parts) == 6 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "strikes" && parts[5] == "remove":
					rt.escrowHandler.AdminRemoveStrike(w, r, userID, parts[3])
				case rt.identityAdmin != nil && path == "/api/admin/identity/lookup" && r.Method == http.MethodGet:
					rt.identityAdmin.Lookup(w, r)
				case rt.identityAdmin != nil && path == "/api/admin/payout-accounts/review" && r.Method == http.MethodGet:
					rt.identityAdmin.PayoutReviews(w, r)
				case rt.identityAdmin != nil && len(parts) == 5 && parts[1] == "admin" && parts[2] == "payout-accounts" && parts[4] == "review":
					rt.identityAdmin.ReviewPayoutAccount(w, r, userID)
				case rt.identityAdmin != nil && path == "/api/admin/business-verifications/review" && r.Method == http.MethodGet:
					rt.identityAdmin.BusinessReviews(w, r)
				case rt.identityAdmin != nil && len(parts) == 5 && parts[1] == "admin" && parts[2] == "business-verifications" && parts[4] == "review":
					rt.identityAdmin.ReviewBusiness(w, r, userID)
				case rt.identityAdmin != nil && path == "/api/admin/email-stats" && r.Method == http.MethodGet:
					rt.identityAdmin.EmailStats(w, r)
				case rt.identityAdmin != nil && path == "/api/admin/google-links" && r.Method == http.MethodGet:
					rt.identityAdmin.GoogleLinks(w, r)
				case rt.identityAdmin != nil && path == "/api/admin/recovery-requests" && r.Method == http.MethodGet:
					rt.identityAdmin.RecoveryRequests(w, r)
				case rt.identityAdmin != nil && len(parts) == 5 && parts[1] == "admin" && parts[2] == "recovery-requests" && parts[4] == "review":
					rt.identityAdmin.ReviewRecoveryRequest(w, r, userID)
				case path == "/api/admin/couriers/switch":
					rt.couriers.AdminSwitch(w, r, userID, rt.staffName(r, userID))
				case path == "/api/admin/couriers":
					rt.couriers.AdminIssues(w, r)
				case len(parts) == 5 && parts[2] == "couriers" && parts[4] == "resolve":
					rt.couriers.AdminResolve(w, r, userID, parts[3])
				case path == "/api/admin/payouts":
					rt.paymentHandler.MoneyQueue(w, r)
				case path == "/api/admin/return-costs":
					rt.paymentHandler.AdminReturnCosts(w, r)
				case len(parts) == 5 && parts[2] == "return-costs" && (parts[4] == "decide" || parts[4] == "waive"):
					rt.paymentHandler.DecideReturnCost(w, r, userID, parts[3], parts[4])
				case len(parts) == 5 && (parts[2] == "payouts" || parts[2] == "refunds") && parts[4] == "retry":
					rt.paymentHandler.RetryMoney(w, r, userID, parts[2], parts[3])
				case rt.rewardsHandler != nil && path == "/api/admin/rewards/summary":
					rt.rewardsHandler.Summary(w, r)
				case rt.rewardsHandler != nil && len(parts) == 5 && parts[2] == "users" && parts[4] == "credits":
					rt.rewardsHandler.UserCredit(w, r, parts[3])
				case rt.rewardsHandler != nil && len(parts) == 6 && parts[2] == "users" && parts[4] == "credits" && parts[5] == "cancel":
					rt.rewardsHandler.CancelCredit(w, r, parts[3], userID)
				case rt.waitlistHandler != nil && path == "/api/admin/waitlist":
					rt.waitlistHandler.AdminList(w, r)
				case rt.waitlistHandler != nil && path == "/api/admin/waitlist/export":
					rt.waitlistHandler.AdminExportCSV(w, r)
				case rt.waitlistHandler != nil && path == "/api/admin/waitlist/invite":
					rt.waitlistHandler.AdminInvite(w, r)
				case path == "/api/admin/kyc/pending" && r.Method == http.MethodGet:
					rt.kycHandler.ListPending(w, r)
				case strings.HasPrefix(path, "/api/admin/kyc/") && strings.HasSuffix(path, "/review"):
					rt.kycHandler.AdminReview(w, r, userID)
				default:
					handlers.JSONError(w, http.StatusNotFound, "Admin endpoint not found")
				}
			})).ServeHTTP(w, r)

		default:
			handlers.JSONError(w, http.StatusNotFound, "Endpoint not found")
		}
	})).ServeHTTP(w, r)
}

// kycHandoffAllowedPaths are the only endpoints a phone handoff session may use.
var kycHandoffAllowedPaths = map[string]bool{
	"/api/auth/me":             true,
	"/api/users/me":            true,
	"/api/auth/logout":         true,
	"/api/kyc/status":          true,
	"/api/kyc/history":         true,
	"/api/kyc/smile/session":   true,
	"/api/kyc/smile/submitted": true,
}

// supportViewer returns the signed-in customer for the support chat, or nil
// for guests. Sessions that are only half signed in (waiting for a 2FA code)
// or limited to the phone identity check count as guests.
func (rt *Router) supportViewer(r *http.Request) *handlers.SupportViewer {
	claims := rt.jwtMw.OptionalClaims(r)
	if claims == nil || rt.authHandler.IsMFAPendingSession(claims.SessionID) || rt.authHandler.IsKYCOnlySession(claims.SessionID) {
		return nil
	}
	user, err := rt.authHandler.LookupUser(r.Context(), claims.UserID)
	if err != nil {
		return nil
	}
	return &handlers.SupportViewer{UserID: user.ID, Email: user.Email, Name: user.Name}
}

// adminRoutePermission is the permission an /api/admin/... route needs.
// Anything not listed here is administration (admins only).
func adminRoutePermission(path, method string, parts []string) middleware.Permission {
	switch {
	// The courier switch is admins only (support sees the status, not the switch).
	case path == "/api/admin/couriers/switch":
		return middleware.PermAdmin
	case len(parts) >= 3 && parts[1] == "admin" && parts[2] == "support":
		return middleware.PermSupport
	case path == "/api/admin/couriers" && method == http.MethodGet,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "couriers" && parts[4] == "resolve" && method == http.MethodPost:
		return middleware.PermCouriers
	case path == "/api/admin/disputes" && method == http.MethodGet,
		path == "/api/admin/queue-state" && method == http.MethodGet,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "evidence" && method == http.MethodGet,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "verdict" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "suggest-offer" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "escalate" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "claim" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "ask-for-more" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "review-ruling" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "extend-return-address" && method == http.MethodPost,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "appeals" && parts[4] == "decide" && method == http.MethodPost,
		path == "/api/admin/return-costs" && method == http.MethodGet,
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "return-costs" && parts[4] == "decide" && method == http.MethodPost:
		return middleware.PermDisputes
	case len(parts) == 5 && parts[1] == "admin" && parts[2] == "disputes" && parts[4] == "assign" && method == http.MethodPost,
		path == "/api/admin/mediators" && method == http.MethodGet,
		// Seller strikes: admins and senior mediators see and remove them.
		len(parts) == 5 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "strikes" && method == http.MethodGet,
		len(parts) == 6 && parts[1] == "admin" && parts[2] == "users" && parts[4] == "strikes" && parts[5] == "remove" && method == http.MethodPost:
		return middleware.PermCaseRouting
	default:
		return middleware.PermAdmin
	}
}

// staffName is the display name of the staff member replying to a ticket.
func (rt *Router) staffName(r *http.Request, userID uuid.UUID) string {
	if user, err := rt.authHandler.LookupUser(r.Context(), userID); err == nil {
		return user.Name
	}
	return ""
}

// hasSessionCredentials reports whether a request carries sign-in credentials:
// an Authorization header or the httpOnly session cookie. Routes that have both
// an anonymous and a signed-in form use it to pick the signed-in one.
func hasSessionCredentials(r *http.Request) bool {
	if r.Header.Get("Authorization") != "" {
		return true
	}
	cookie, err := r.Cookie(handlers.SessionCookieName)
	return err == nil && cookie.Value != ""
}
