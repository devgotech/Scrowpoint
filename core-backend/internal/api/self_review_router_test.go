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

// An admin can't decide their own identity check (403, nothing recorded);
// another admin can, and the audit log and the check say who did.
func TestAdminCantReviewTheirOwnIdentityCheck(t *testing.T) {
	t.Setenv("ENV", "test")
	t.Setenv("S3_PRIVATE_BUCKET_NAME", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")

	ctx := context.Background()
	auth := services.NewAuthService()
	signUp := func(email, name string) *db.User {
		u, err := auth.SignUp(ctx, services.SignUpInput{Email: email, Password: "test-pass-123", Name: name, Role: db.RoleAdmin})
		if err != nil {
			t.Fatalf("SignUp %s: %v", email, err)
		}
		return u
	}
	owner, other := signUp("self-owner@example.com", "Owner Admin"), signUp("self-other@example.com", "Other Admin")
	owner.Role = db.RoleBuyer // set back to admin once their check is in
	tokens := middleware.NewAuthMiddleware("self-review-secret")
	token := func(u *db.User) string {
		tok, err := tokens.GenerateToken(u, uuid.New(), time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		return tok
	}

	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	disputes := services.NewDisputeService(orders, escrow, auth)
	kyc := services.NewKYCService(auth, nil)
	moderation := services.NewModerationService(auth, disputes, orders, kyc)
	payments := services.NewPaymentService("", escrow, orders, auth)
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokens), handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(kyc), handlers.NewListingHandler(listings), handlers.NewOrderHandler(orders),
		handlers.NewEscrowHandler(escrow), handlers.NewPaymentHandler(payments), handlers.NewDisputeHandler(disputes),
		handlers.NewAdminHandler(disputes, moderation, handlers.NewMediaHandler()),
		handlers.NewNotificationHandler(services.NewNotificationService()), tokens, handlers.NewMediaHandler(),
	)
	router.RegisterExtendedHandlers(handlers.NewWaitlistHandler(services.NewWaitlistService()), nil)
	auditLog := services.NewMemoryAuditStore()
	router.SetAuditStore(auditLog)

	folder := services.IdentityDocumentFolder + "/" + owner.ID.String() + "/"
	check, err := kyc.SubmitKYC(ctx, owner.ID, services.KYCSubmitInput{
		IDType: "passport", IDNumber: "a1234 5678",
		DocumentURL: folder + uuid.NewString() + ".jpg", SelfieURL: folder + uuid.NewString() + ".png",
	})
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	// Staff can't start an identity check, so the case this guards is a
	// customer who sent one and was then hired: the check is theirs.
	owner.Role = db.RoleAdmin
	stored := func() *db.UserVerification { return kyc.Verifications[owner.ID][0] }
	review := func(as *db.User) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/admin/kyc/"+check.ID.String()+"/review", strings.NewReader(`{"approve":true,"legalName":"Ada Obi"}`))
		req.Header.Set("Authorization", "Bearer "+token(as))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	rec := review(owner)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "You can't review your own identity check. Ask another admin.") {
		t.Fatalf("self-review = %d %s", rec.Code, rec.Body.String())
	}
	if owner.KYCStatus == db.KYCApproved || stored().ReviewedBy != nil {
		t.Fatalf("a refused review still changed the check: status %q, reviewer %v", owner.KYCStatus, stored().ReviewedBy)
	}
	if entries, _ := auditLog.ListAuditEntries(ctx, db.AuditFilter{}); len(entries) != 0 {
		t.Fatalf("a refused review was written to the audit log: %+v", entries)
	}

	rec = review(other)
	if rec.Code != http.StatusOK {
		t.Fatalf("review by another admin = %d %s", rec.Code, rec.Body.String())
	}
	if owner.KYCStatus != db.KYCApproved || stored().ReviewedBy == nil || *stored().ReviewedBy != other.ID || stored().ReviewedAt == nil {
		t.Fatalf("approval not recorded: status %q, reviewer %v", owner.KYCStatus, stored().ReviewedBy)
	}
	entries, _ := auditLog.ListAuditEntries(ctx, db.AuditFilter{})
	if len(entries) != 1 || entries[0].Action != "identity.reviewed" || entries[0].ActorID != other.ID ||
		entries[0].ActorName != "Other Admin" || entries[0].TargetID != check.ID.String() {
		t.Fatalf("audit log = %+v, want one identity.reviewed entry by the other admin", entries)
	}
}
