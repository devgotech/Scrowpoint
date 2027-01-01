package api

import (
	"context"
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

func TestRouterDispatchesPublicAndAuthenticatedRoutes(t *testing.T) {
	t.Setenv("ENV", "test")
	t.Setenv("S3_PRIVATE_BUCKET_NAME", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")

	auth := services.NewAuthService()
	buyer, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-buyer@example.com", Password: "test-pass-123", Name: "Router Buyer",
	})
	if err != nil {
		t.Fatalf("create buyer: %v", err)
	}
	admin, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-admin@example.com", Password: "test-pass-123", Name: "Router Admin", Role: db.RoleAdmin,
	})
	if err != nil {
		t.Fatalf("create admin: %v", err)
	}
	mediator, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-mediator@example.com", Password: "test-pass-123", Name: "Router Mediator", Role: db.RoleMediator,
	})
	if err != nil {
		t.Fatalf("create mediator: %v", err)
	}
	supportAgent, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-support@example.com", Password: "test-pass-123", Name: "Router Support", Role: db.RoleSupport,
	})
	if err != nil {
		t.Fatalf("create support agent: %v", err)
	}
	tokenMiddleware := middleware.NewAuthMiddleware("router-test-secret")
	reported, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-reported@example.com", Password: "test-pass-123", Name: "Router Reported",
	})
	if err != nil {
		t.Fatalf("SignUp reported returned error: %v", err)
	}
	buyerToken, err := tokenMiddleware.GenerateToken(buyer, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("generate buyer token: %v", err)
	}
	adminToken, err := tokenMiddleware.GenerateToken(admin, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("generate admin token: %v", err)
	}
	mediatorToken, err := tokenMiddleware.GenerateToken(mediator, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("generate mediator token: %v", err)
	}
	supportToken, err := tokenMiddleware.GenerateToken(supportAgent, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("generate support token: %v", err)
	}
	senior, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-senior@example.com", Password: "test-pass-123", Name: "Router Senior", Role: db.RoleSeniorMediator,
	})
	if err != nil {
		t.Fatalf("create senior mediator: %v", err)
	}
	seniorToken, err := tokenMiddleware.GenerateToken(senior, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("generate senior token: %v", err)
	}

	roleSwap, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "router-roleswap@example.com", Password: "test-pass-123", Name: "Router Roleswap", Role: db.RoleSupport,
	})
	if err != nil {
		t.Fatalf("create role-swap agent: %v", err)
	}

	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	disputes := services.NewDisputeService(orders, escrow, auth)
	kyc := services.NewKYCService(auth, nil)
	moderation := services.NewModerationService(auth, disputes, orders, kyc)
	payments := services.NewPaymentService("", escrow, orders, auth)
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokenMiddleware),
		handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(kyc),
		handlers.NewListingHandler(listings),
		handlers.NewOrderHandler(orders),
		handlers.NewEscrowHandler(escrow),
		handlers.NewPaymentHandler(payments),
		handlers.NewDisputeHandler(disputes),
		handlers.NewAdminHandler(disputes, moderation, handlers.NewMediaHandler()),
		handlers.NewNotificationHandler(services.NewNotificationService()),
		tokenMiddleware,
		handlers.NewMediaHandler(),
	)
	router.RegisterExtendedHandlers(handlers.NewWaitlistHandler(services.NewWaitlistService()), nil)
	router.SetStaffHandler(handlers.NewStaffHandler(auth, disputes))
	auditLog := services.NewMemoryAuditStore()
	router.SetAuditStore(auditLog)

	type routeCase struct {
		name   string
		method string
		path   string
		body   string
		token  string
		want   int
	}
	id := uuid.NewString()
	cases := []routeCase{
		{"health root", http.MethodGet, "/", "", "", http.StatusOK},
		{"config", http.MethodGet, "/api/config", "", "", http.StatusOK},
		// Courier through Scrowpoint (D6) is off without a provider.
		{"courier status", http.MethodGet, "/api/couriers/status", "", "", http.StatusOK},
		{"courier webhook while off", http.MethodPost, "/api/couriers/webhooks/terminal", "{}", "", http.StatusNotFound},
		{"pickup address while off", http.MethodGet, "/api/users/me/pickup-address", "", buyerToken, http.StatusNotFound},
		{"pickup address needs sign-in", http.MethodGet, "/api/users/me/pickup-address", "", "", http.StatusUnauthorized},
		{"courier quotes while off", http.MethodPost, "/api/listings/" + id + "/courier-quotes", "{}", buyerToken, http.StatusNotFound},
		{"order courier while off", http.MethodGet, "/api/orders/" + id + "/courier", "", buyerToken, http.StatusNotFound},
		{"courier issues are admin only", http.MethodGet, "/api/admin/couriers", "", mediatorToken, http.StatusForbidden},
		{"courier resolve is admin only", http.MethodPost, "/api/admin/couriers/00000000-0000-0000-0000-000000000001/resolve", "{}", mediatorToken, http.StatusForbidden},
		{"courier issues while off", http.MethodGet, "/api/admin/couriers", "", adminToken, http.StatusNotFound},
		{"courier switch is closed to support", http.MethodPost, "/api/admin/couriers/switch", `{"on":false}`, supportToken, http.StatusForbidden},
		{"courier switch is closed to mediators", http.MethodPost, "/api/admin/couriers/switch", `{"on":false}`, mediatorToken, http.StatusForbidden},
		{"courier switch is closed to senior mediators", http.MethodPost, "/api/admin/couriers/switch", `{"on":false}`, seniorToken, http.StatusForbidden},
		{"courier switch is closed to buyers", http.MethodPost, "/api/admin/couriers/switch", `{"on":false}`, buyerToken, http.StatusForbidden},
		{"courier switch for admins (no courier service here)", http.MethodPost, "/api/admin/couriers/switch", `{"on":false}`, adminToken, http.StatusNotFound},
		{"signup", http.MethodPost, "/api/auth/register", "{}", "", http.StatusBadRequest},
		{"login", http.MethodPost, "/api/auth/login", "{}", "", http.StatusUnauthorized},
		{"oauth", http.MethodPost, "/api/auth/oauth/google", "{}", "", http.StatusBadRequest},
		{"verify email", http.MethodPost, "/api/auth/verify-email", "{}", buyerToken, http.StatusBadRequest},
		{"request password reset", http.MethodPost, "/api/auth/request-password-reset", "{}", "", http.StatusBadRequest},
		{"reset password", http.MethodPost, "/api/auth/reset-password", "{}", "", http.StatusBadRequest},
		{"waitlist status", http.MethodGet, "/api/waitlist/status", "", "", http.StatusOK},
		{"support messages", http.MethodGet, "/api/support/messages?sessionId=router-session-000000000001", "", "", http.StatusOK},
		{"support chat list", http.MethodGet, "/api/support/conversations?sessionIds=router-session-000000000001", "", "", http.StatusOK},
		{"support ticket", http.MethodPost, "/api/support/tickets", `{"sessionId":"router-session-000000000002","message":"help"}`, "", http.StatusCreated},
		{"support inbox for admins", http.MethodGet, "/api/admin/support/tickets", "", adminToken, http.StatusOK},
		{"support inbox closed to buyers", http.MethodGet, "/api/admin/support/tickets", "", buyerToken, http.StatusForbidden},
		{"support inbox closed to mediators", http.MethodGet, "/api/admin/support/tickets", "", mediatorToken, http.StatusForbidden},
		{"support inbox for support agents", http.MethodGet, "/api/admin/support/tickets", "", supportToken, http.StatusOK},
		{"support agents open threads", http.MethodGet, "/api/admin/support/tickets/SUP-1", "", supportToken, http.StatusNotFound},
		{"support agents reply", http.MethodPost, "/api/admin/support/tickets/SUP-1/reply", `{"text":""}`, supportToken, http.StatusBadRequest},
		{"support agents set status", http.MethodPost, "/api/admin/support/tickets/SUP-1/status", `{"status":"closed"}`, supportToken, http.StatusNotFound},
		{"support agents claim tickets", http.MethodPost, "/api/admin/support/tickets/SUP-1/assign", `{"action":"claim"}`, supportToken, http.StatusNotFound},
		{"support assign needs an action", http.MethodPost, "/api/admin/support/tickets/SUP-1/assign", `{"action":"steal"}`, supportToken, http.StatusBadRequest},
		{"support agents see their ratings", http.MethodGet, "/api/admin/support/ratings", "", supportToken, http.StatusOK},
		{"admins see all ratings", http.MethodGet, "/api/admin/support/ratings", "", adminToken, http.StatusOK},
		{"ratings closed to buyers", http.MethodGet, "/api/admin/support/ratings", "", buyerToken, http.StatusForbidden},
		{"customer ends an unknown chat", http.MethodPost, "/api/support/conversation/end", `{"sessionId":"router-session-000000000003"}`, "", http.StatusNotFound},
		{"customer rates an open chat", http.MethodPost, "/api/support/rating", `{"sessionId":"router-session-000000000002","rating":5}`, "", http.StatusConflict},
		{"support agent summary forbidden", http.MethodGet, "/api/admin/summary", "", supportToken, http.StatusForbidden},
		{"support agent disputes forbidden", http.MethodGet, "/api/admin/disputes", "", supportToken, http.StatusForbidden},
		{"support agent staff list forbidden", http.MethodGet, "/api/admin/staff", "", supportToken, http.StatusForbidden},
		{"support agent invitations forbidden", http.MethodPost, "/api/admin/staff/invitations", `{"email":"x@example.com","role":"support"}`, supportToken, http.StatusForbidden},
		{"support agent pending kyc forbidden", http.MethodGet, "/api/admin/kyc/pending", "", supportToken, http.StatusForbidden},
		{"support agent waitlist forbidden", http.MethodGet, "/api/admin/waitlist", "", supportToken, http.StatusForbidden},
		{"support agent email stats forbidden", http.MethodGet, "/api/admin/email-stats", "", supportToken, http.StatusForbidden},
		{"support agent google links forbidden", http.MethodGet, "/api/admin/google-links", "", supportToken, http.StatusForbidden},
		{"mediator google links forbidden", http.MethodGet, "/api/admin/google-links", "", mediatorToken, http.StatusForbidden},
		{"buyer google links forbidden", http.MethodGet, "/api/admin/google-links", "", buyerToken, http.StatusForbidden},
		{"seniors list mediators to assign", http.MethodGet, "/api/admin/mediators", "", seniorToken, http.StatusOK},
		{"mediators can't list mediators", http.MethodGet, "/api/admin/mediators", "", mediatorToken, http.StatusForbidden},
		{"seniors assign cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/assign", "", seniorToken, http.StatusNotFound},
		{"mediators can't assign cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/assign", "", mediatorToken, http.StatusForbidden},
		{"mediators escalate", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/escalate", `{"reason":"fraud"}`, mediatorToken, http.StatusNotFound},
		{"mediators ask for more evidence", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/ask-for-more", `{"party":"buyer","request":"A photo of the IMEI label"}`, mediatorToken, http.StatusNotFound},
		{"support can't ask for more evidence", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/ask-for-more", `{"party":"buyer","request":"A photo of the IMEI label"}`, supportToken, http.StatusForbidden},
		{"buyers can't ask for more evidence", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/ask-for-more", `{"party":"buyer","request":"A photo of the IMEI label"}`, buyerToken, http.StatusForbidden},
		{"seniors review rulings", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/review-ruling", `{"approve":true}`, seniorToken, http.StatusNotFound},
		{"seniors can't manage staff", http.MethodGet, "/api/admin/staff", "", seniorToken, http.StatusForbidden},
		{"mediators take cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/claim", "", mediatorToken, http.StatusNotFound},
		{"seniors take cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/claim", "", seniorToken, http.StatusNotFound},
		{"support can't take cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/claim", "", supportToken, http.StatusForbidden},
		{"buyers can't take cases", http.MethodPost, "/api/admin/disputes/" + uuid.NewString() + "/claim", "", buyerToken, http.StatusForbidden},
		{"seniors can't change roles", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"mediator"}`, seniorToken, http.StatusForbidden},
		{"mediators can't change roles", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"mediator"}`, mediatorToken, http.StatusForbidden},
		{"support can't change roles", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"mediator"}`, supportToken, http.StatusForbidden},
		{"admins can't change their own role", http.MethodPost, "/api/admin/staff/" + admin.ID.String() + "/role", `{"role":"support"}`, adminToken, http.StatusForbidden},
		{"role must be a staff role", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"admin"}`, adminToken, http.StatusBadRequest},
		{"role change needs staff", http.MethodPost, "/api/admin/staff/" + buyer.ID.String() + "/role", `{"role":"mediator"}`, adminToken, http.StatusNotFound},
		{"admins change roles", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"mediator"}`, adminToken, http.StatusOK},
		{"same role again", http.MethodPost, "/api/admin/staff/" + roleSwap.ID.String() + "/role", `{"role":"mediator"}`, adminToken, http.StatusBadRequest},
		{"seniors see the dispute queue", http.MethodGet, "/api/admin/disputes", "", seniorToken, http.StatusOK},
		{"admins set ruling limits", http.MethodPost, "/api/admin/staff/" + mediator.ID.String() + "/ruling-limit", `{"rulingLimit":250000}`, adminToken, http.StatusOK},
		{"admins read the audit log", http.MethodGet, "/api/admin/audit?action=staff", "", adminToken, http.StatusOK},
		{"audit log closed to seniors", http.MethodGet, "/api/admin/audit", "", seniorToken, http.StatusForbidden},
		{"audit log closed to support", http.MethodGet, "/api/admin/audit", "", supportToken, http.StatusForbidden},
		{"audit log checks dates", http.MethodGet, "/api/admin/audit?from=yesterday", "", adminToken, http.StatusBadRequest},
		{"email reports need a secret", http.MethodPost, "/api/email/webhooks/resend", "{}", "", http.StatusServiceUnavailable},
		{"admins invite senior mediators", http.MethodPost, "/api/admin/staff/invitations", `{"email":"new-senior@example.com","role":"senior_mediator"}`, adminToken, http.StatusCreated},
		{"admins invite support agents", http.MethodPost, "/api/admin/staff/invitations", `{"email":"new-agent@example.com","role":"support"}`, adminToken, http.StatusCreated},
		{"invitations reject admin role", http.MethodPost, "/api/admin/staff/invitations", `{"email":"new-admin@example.com","role":"admin"}`, adminToken, http.StatusBadRequest},
		{"support thread not found", http.MethodGet, "/api/admin/support/tickets/SUP-1", "", adminToken, http.StatusNotFound},
		{"support reply needs text", http.MethodPost, "/api/admin/support/tickets/SUP-1/reply", `{"text":""}`, adminToken, http.StatusBadRequest},
		{"verify imei", http.MethodPost, "/api/listings/verify-imei", `{"imei":"358941092837460"}`, "", http.StatusOK},
		{"public bank resolution", http.MethodGet, "/api/payments/paystack/resolve-account?account_number=0123456789", "", "", http.StatusOK},
		{"public profile", http.MethodGet, "/api/users/" + id + "/public-profile", "", "", http.StatusNotFound},
		{"public seller reviews", http.MethodGet, "/api/sellers/" + id + "/reviews", "", "", http.StatusNotFound},
		{"listing video needs sign-in", http.MethodPost, "/api/listings/" + id + "/video", "{}", "", http.StatusUnauthorized},
		{"listing video", http.MethodPost, "/api/listings/" + id + "/video", "{}", buyerToken, http.StatusNotFound},
		{"remove listing video", http.MethodDelete, "/api/listings/" + id + "/video", "", buyerToken, http.StatusNotFound},
		{"order review needs sign-in", http.MethodGet, "/api/orders/" + id + "/review", "", "", http.StatusUnauthorized},
		{"order review", http.MethodGet, "/api/orders/" + id + "/review", "", buyerToken, http.StatusNotFound},
		{"review needs a rating", http.MethodPost, "/api/orders/" + id + "/review", "{", buyerToken, http.StatusBadRequest},
		{"review reply", http.MethodPost, "/api/orders/" + id + "/review/reply", `{"text":"Thanks"}`, buyerToken, http.StatusNotFound},
		{"paystack webhook", http.MethodPost, "/api/payments/webhook", "{}", "", http.StatusBadRequest},
		{"public listing search", http.MethodGet, "/api/listings", "", "", http.StatusOK},
		{"public listing detail", http.MethodGet, "/api/listings/" + id, "", "", http.StatusNotFound},
		// Anonymous trade chat only exists when ENV=development; this suite runs with ENV=test.
		{"anonymous order chat outside development", http.MethodGet, "/api/orders/" + id + "/messages", "", "", http.StatusUnauthorized},
		{"missing auth", http.MethodGet, "/api/auth/me", "", "", http.StatusUnauthorized},

		{"media presign", http.MethodPost, "/api/media/presign", "{", buyerToken, http.StatusBadRequest},
		{"media complete", http.MethodPost, "/api/media/complete", "{", buyerToken, http.StatusBadRequest},
		{"current user", http.MethodGet, "/api/auth/me", "", buyerToken, http.StatusOK},
		{"logout", http.MethodPost, "/api/auth/logout", "", buyerToken, http.StatusOK},
		{"resend verification without SMTP outside development", http.MethodPost, "/api/auth/resend-verification", "", buyerToken, http.StatusBadGateway},
		{"change password", http.MethodPost, "/api/auth/change-password", "{", buyerToken, http.StatusBadRequest},
		{"sessions", http.MethodGet, "/api/auth/sessions", "", buyerToken, http.StatusOK},
		{"update profile", http.MethodPut, "/api/users/me/profile", `{"name":"Changed"}`, buyerToken, http.StatusOK},
		{"update avatar", http.MethodPut, "/api/users/me/avatar", "{}", buyerToken, http.StatusBadRequest},
		{"saved listings", http.MethodGet, "/api/users/me/saved-listings", "", buyerToken, http.StatusOK},
		{"payment methods", http.MethodGet, "/api/users/me/payment-methods", "", buyerToken, http.StatusOK},
		{"single payment method", http.MethodDelete, "/api/users/me/payment-methods/methods/action/not-a-uuid", "", buyerToken, http.StatusBadRequest},
		{"notifications", http.MethodGet, "/api/notifications", "", buyerToken, http.StatusOK},
		{"mark all notifications", http.MethodPut, "/api/notifications/mark-all-read", "", buyerToken, http.StatusOK},
		{"mark notification", http.MethodPut, "/api/notifications/" + id + "/read", "", buyerToken, http.StatusNotFound},
		{"submit kyc", http.MethodPost, "/api/kyc/submit", "{}", buyerToken, http.StatusBadRequest},
		{"kyc status", http.MethodGet, "/api/kyc/status", "", buyerToken, http.StatusOK},
		{"kyc history", http.MethodGet, "/api/kyc/history", "", buyerToken, http.StatusOK},
		{"create report", http.MethodPost, "/api/reports", `{"targetType":"user","targetId":"` + reported.ID.String() + `","category":"other","reason":"Asked me to pay by transfer"}`, buyerToken, http.StatusCreated},
		{"listing draft", http.MethodGet, "/api/listings/draft", "", buyerToken, http.StatusOK},
		{"upload draft media", http.MethodPost, "/api/listings/draft/media", "{", buyerToken, http.StatusBadRequest},
		{"reorder draft media", http.MethodPut, "/api/listings/draft/media/reorder", "{", buyerToken, http.StatusBadRequest},
		{"delete draft media", http.MethodDelete, "/api/listings/draft/media/" + id, "", buyerToken, http.StatusNotFound},
		{"publish listing", http.MethodPost, "/api/listings/" + id + "/publish", "", buyerToken, http.StatusBadRequest},
		{"save listing", http.MethodPost, "/api/listings/" + id + "/save", "", buyerToken, http.StatusBadRequest},
		{"update listing", http.MethodPut, "/api/listings/" + id, "{}", buyerToken, http.StatusBadRequest},
		{"seller listings", http.MethodGet, "/api/listings/my-listings", "", buyerToken, http.StatusOK},
		{"create order", http.MethodPost, "/api/orders", "{}", buyerToken, http.StatusBadRequest},
		{"list orders", http.MethodGet, "/api/orders", "", buyerToken, http.StatusOK},
		{"order quote", http.MethodGet, "/api/orders/" + id + "/quote", "", buyerToken, http.StatusNotFound},
		{"order tracking", http.MethodGet, "/api/orders/" + id + "/tracking", "", buyerToken, http.StatusNotFound},
		{"order receipt", http.MethodGet, "/api/orders/" + id + "/receipt", "", buyerToken, http.StatusNotFound},
		{"order detail", http.MethodGet, "/api/orders/" + id, "", buyerToken, http.StatusNotFound},
		{"order messages", http.MethodPost, "/api/orders/" + id + "/messages", "{}", buyerToken, http.StatusBadRequest},
		{"confirm receipt", http.MethodPost, "/api/orders/" + id + "/confirm-receipt", "", buyerToken, http.StatusBadRequest},
		{"mark received", http.MethodPost, "/api/orders/" + id + "/received", "", buyerToken, http.StatusNotFound},
		{"release payment", http.MethodPost, "/api/orders/" + id + "/release", "", buyerToken, http.StatusNotFound},
		{"order device check", http.MethodGet, "/api/orders/" + id + "/device-check", "", buyerToken, http.StatusNotFound},
		{"order IMEI photo needs sign-in", http.MethodGet, "/api/orders/" + id + "/imei-photo", "", "", http.StatusUnauthorized},
		{"order IMEI photo", http.MethodGet, "/api/orders/" + id + "/imei-photo", "", buyerToken, http.StatusNotFound},
		{"listing IMEI photo needs sign-in", http.MethodGet, "/api/listings/" + id + "/imei-photo", "", "", http.StatusUnauthorized},
		{"listing IMEI photo", http.MethodGet, "/api/listings/" + id + "/imei-photo", "", buyerToken, http.StatusNotFound},
		{"draft IMEI photo", http.MethodPut, "/api/listings/draft/imei-photo", "{", buyerToken, http.StatusBadRequest},
		{"remove draft IMEI photo", http.MethodDelete, "/api/listings/draft/imei-photo", "", buyerToken, http.StatusNotFound},
		{"ship order", http.MethodPost, "/api/orders/" + id + "/ship", `{"carrier":"GIG","trackingNumber":"GIG-1"}`, buyerToken, http.StatusNotFound},
		{"buyers can't mark an order paid", http.MethodPost, "/api/escrow/fund", `{"orderId":"` + id + `"}`, buyerToken, http.StatusNotFound},
		{"escrow status", http.MethodGet, "/api/escrow/" + id + "/status", "", buyerToken, http.StatusNotFound},
		{"escrow ledger", http.MethodGet, "/api/escrow/" + id + "/ledger", "", buyerToken, http.StatusNotFound},
		{"initialize payment", http.MethodPost, "/api/payments/initialize", "{}", buyerToken, http.StatusBadRequest},
		{"resolve bank", http.MethodGet, "/api/payments/paystack/resolve-account?accountNumber=0123456789", "", buyerToken, http.StatusOK},
		{"earnings", http.MethodGet, "/api/seller/earnings-summary", "", buyerToken, http.StatusOK},
		{"request payout (automatic now)", http.MethodPost, "/api/payouts", "{}", buyerToken, http.StatusGone},
		{"list payouts", http.MethodGet, "/api/payouts", "", buyerToken, http.StatusOK},
		{"open dispute", http.MethodPost, "/api/disputes", "{", buyerToken, http.StatusBadRequest},
		{"dispute timeline", http.MethodGet, "/api/disputes/" + id + "/timeline", "", buyerToken, http.StatusNotFound},
		{"submit dispute evidence", http.MethodPost, "/api/disputes/" + id + "/evidence", "{", buyerToken, http.StatusBadRequest},
		{"finalize dispute evidence", http.MethodPost, "/api/disputes/" + id + "/submit", "", buyerToken, http.StatusNotFound},
		{"respond to dispute", http.MethodPost, "/api/disputes/" + id + "/respond", "{", buyerToken, http.StatusBadRequest},
		{"dispute return label", http.MethodGet, "/api/disputes/" + id + "/return-label", "", buyerToken, http.StatusNotFound},
		{"mark return shipped", http.MethodPost, "/api/disputes/" + id + "/return-shipped", "{}", buyerToken, http.StatusBadRequest},
		{"confirm return", http.MethodPost, "/api/disputes/" + id + "/confirm-return", "", buyerToken, http.StatusBadRequest},
		{"dispute subcase", http.MethodPost, "/api/disputes/" + id + "/sub-case", "{}", buyerToken, http.StatusNotFound},
		{"dispute appeal", http.MethodPost, "/api/disputes/" + id + "/appeal", "{}", buyerToken, http.StatusNotFound},
		{"admin route forbidden", http.MethodGet, "/api/admin/summary", "", buyerToken, http.StatusForbidden},
		{"admin summary", http.MethodGet, "/api/admin/summary", "", adminToken, http.StatusOK},
		{"admin metrics", http.MethodGet, "/api/admin/metrics", "", adminToken, http.StatusOK},
		{"admin metrics for today", http.MethodGet, "/api/admin/metrics?range=today", "", adminToken, http.StatusOK},
		{"admin metrics bad range", http.MethodGet, "/api/admin/metrics?range=week", "", adminToken, http.StatusBadRequest},
		{"admin metrics post", http.MethodPost, "/api/admin/metrics", "{}", adminToken, http.StatusMethodNotAllowed},
		{"buyer metrics forbidden", http.MethodGet, "/api/admin/metrics", "", buyerToken, http.StatusForbidden},
		{"mediator metrics forbidden", http.MethodGet, "/api/admin/metrics", "", mediatorToken, http.StatusForbidden},
		{"support agent metrics forbidden", http.MethodGet, "/api/admin/metrics", "", supportToken, http.StatusForbidden},
		{"mediator disputes", http.MethodGet, "/api/admin/disputes", "", mediatorToken, http.StatusOK},
		{"mediator summary forbidden", http.MethodGet, "/api/admin/summary", "", mediatorToken, http.StatusForbidden},
		{"mediator reports forbidden", http.MethodGet, "/api/admin/reports", "", mediatorToken, http.StatusForbidden},
		{"mediator dispute assignment forbidden", http.MethodPost, "/api/admin/disputes/" + id + "/assign", "{}", mediatorToken, http.StatusForbidden},
		{"mediator kyc forbidden", http.MethodPost, "/api/admin/kyc/" + id + "/review", "{}", mediatorToken, http.StatusForbidden},
		{"mediator invitation forbidden", http.MethodPost, "/api/admin/mediators/invitations", `{"email":"new-mediator@example.com"}`, mediatorToken, http.StatusForbidden},
		{"admin mediator invitation", http.MethodPost, "/api/admin/mediators/invitations", `{"email":"new-mediator@example.com"}`, adminToken, http.StatusCreated},
		{"mediator invitation acceptance invalid token", http.MethodPost, "/api/auth/mediator-invitations/accept", `{"token":"invalid","name":"New Mediator","password":"mediator-test-pass-123"}`, "", http.StatusBadRequest},
		{"admin disputes", http.MethodGet, "/api/admin/disputes", "", adminToken, http.StatusOK},
		{"admin assign", http.MethodPost, "/api/admin/disputes/" + id + "/assign", "", adminToken, http.StatusNotFound},
		{"admin evidence", http.MethodGet, "/api/admin/disputes/" + id + "/evidence", "", adminToken, http.StatusNotFound},
		{"admin verdict", http.MethodPost, "/api/admin/disputes/" + id + "/verdict", "{}", adminToken, http.StatusBadRequest},
		{"mediator verdict", http.MethodPost, "/api/admin/disputes/" + id + "/verdict", "{}", mediatorToken, http.StatusBadRequest},
		{"admin appeal decision", http.MethodPost, "/api/admin/appeals/" + id + "/decide", "{}", adminToken, http.StatusBadRequest},
		{"mediator appeal decision", http.MethodPost, "/api/admin/appeals/" + id + "/decide", "{}", mediatorToken, http.StatusBadRequest},
		{"admin reports", http.MethodGet, "/api/admin/reports", "", adminToken, http.StatusOK},
		{"admin dismiss report", http.MethodPost, "/api/admin/reports/" + id + "/dismiss", "{}", adminToken, http.StatusBadRequest},
		{"admin suspend user", http.MethodPost, "/api/admin/users/" + id + "/suspend", "{}", adminToken, http.StatusBadRequest},
		{"admin kyc review", http.MethodPost, "/api/admin/kyc/" + id + "/review", "{}", adminToken, http.StatusBadRequest},
		{"admin pending kyc", http.MethodGet, "/api/admin/kyc/pending", "", adminToken, http.StatusOK},
		{"mediator pending kyc forbidden", http.MethodGet, "/api/admin/kyc/pending", "", mediatorToken, http.StatusForbidden},
		{"admin waitlist", http.MethodGet, "/api/admin/waitlist", "", adminToken, http.StatusOK},
		{"admin waitlist export", http.MethodGet, "/api/admin/waitlist/export", "", adminToken, http.StatusOK},
		{"buyer waitlist export forbidden", http.MethodGet, "/api/admin/waitlist/export", "", buyerToken, http.StatusForbidden},
		{"mediator waitlist forbidden", http.MethodGet, "/api/admin/waitlist", "", mediatorToken, http.StatusForbidden},
		{"admin unknown route", http.MethodGet, "/api/admin/unknown", "", adminToken, http.StatusNotFound},
		{"unknown authenticated route", http.MethodGet, "/api/unknown", "", buyerToken, http.StatusNotFound},
	}

	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
			if test.token != "" {
				request.Header.Set("Authorization", "Bearer "+test.token)
			}
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, request)
			if recorder.Code != test.want {
				t.Fatalf("status = %d, want %d; body: %s", recorder.Code, test.want, recorder.Body.String())
			}
		})
	}

	// Successful money and access actions are in the audit log; failed ones
	// (the suspension without a reason) aren't.
	entries, _ := auditLog.ListAuditEntries(context.Background(), db.AuditFilter{Limit: 200})
	found := map[string]db.AuditEntry{}
	for _, e := range entries {
		found[e.Action+" "+e.TargetID] = e
	}
	invite, ok := found["staff.invited new-senior@example.com"]
	if !ok || invite.ActorID != admin.ID || invite.ActorName != "Router Admin" || invite.Details["role"] != "senior_mediator" {
		t.Fatalf("senior invitation audit entry = %+v (all: %v)", invite, found)
	}
	limit, ok := found["staff.ruling_limit_set "+mediator.ID.String()]
	if !ok || limit.Details["rulingLimit"] != float64(250000) || limit.TargetType != "user" {
		t.Fatalf("ruling limit audit entry = %+v", limit)
	}
	roleSet, ok := found["staff.role_set "+roleSwap.ID.String()]
	if !ok || roleSet.Details["oldRole"] != "support" || roleSet.Details["newRole"] != "mediator" ||
		roleSet.Details["casesReturned"] != float64(0) || roleSet.TargetType != "user" {
		t.Fatalf("role change audit entry = %+v", roleSet)
	}
	if swapped, _ := auth.GetUserByID(context.Background(), roleSwap.ID); swapped.Role != db.RoleMediator || swapped.RulingLimit != services.DefaultRulingLimit {
		t.Fatalf("after the role change: %s limit %v", swapped.Role, swapped.RulingLimit)
	}
	for key := range found {
		if strings.HasPrefix(key, "account.suspended") {
			t.Fatalf("a failed suspension was recorded: %s", key)
		}
	}

	// A signed-in customer's support ticket uses their account, not the body.
	supportRequest := httptest.NewRequest(http.MethodPost, "/api/support/tickets",
		strings.NewReader(`{"sessionId":"router-signed-in-0000000000001","message":"help","userEmail":"eve@example.com"}`))
	supportRequest.Header.Set("Authorization", "Bearer "+buyerToken)
	supportRecorder := httptest.NewRecorder()
	router.ServeHTTP(supportRecorder, supportRequest)
	if supportRecorder.Code != http.StatusCreated || !strings.Contains(supportRecorder.Body.String(), `"userEmail":"router-buyer@example.com"`) ||
		!strings.Contains(supportRecorder.Body.String(), `"signedIn":true`) {
		t.Fatalf("signed-in support ticket = %d %s", supportRecorder.Code, supportRecorder.Body.String())
	}

	invitationToken, _, err := auth.CreateMediatorInvitation(context.Background(), admin.ID, "accepted-mediator@example.com")
	if err != nil {
		t.Fatalf("create mediator invitation for acceptance route: %v", err)
	}
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/auth/mediator-invitations/accept",
		strings.NewReader(`{"token":"`+invitationToken+`","name":"Accepted Mediator","password":"mediator-test-pass-123"}`),
	)
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated {
		t.Fatalf("mediator invitation acceptance status = %d, want %d; body: %s", recorder.Code, http.StatusCreated, recorder.Body.String())
	}
	if accepted := auth.UsersByEmail["accepted-mediator@example.com"]; accepted == nil || accepted.Role != db.RoleMediator {
		t.Fatalf("invitation acceptance did not create a mediator account: %+v", accepted)
	}

	// A support invitation creates a support account through the same link.
	supportInvite, _, err := auth.CreateStaffInvitation(context.Background(), admin.ID, "accepted-agent@example.com", db.RoleSupport)
	if err != nil {
		t.Fatalf("create support invitation: %v", err)
	}
	request = httptest.NewRequest(http.MethodPost, "/api/auth/mediator-invitations/accept",
		strings.NewReader(`{"token":"`+supportInvite+`","name":"Accepted Agent","password":"support-test-pass-123"}`))
	recorder = httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated || !strings.Contains(recorder.Body.String(), `"role":"support"`) {
		t.Fatalf("support invitation acceptance = %d %s", recorder.Code, recorder.Body.String())
	}
	if accepted := auth.UsersByEmail["accepted-agent@example.com"]; accepted == nil || accepted.Role != db.RoleSupport {
		t.Fatalf("support invitation did not create a support account: %+v", accepted)
	}
}
