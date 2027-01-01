package api

import (
	"context"
	"encoding/json"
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

func TestAuditCoversSellersOwnPayoutAccountChanges(t *testing.T) {
	cases := []struct {
		method, path string
		want         string
	}{
		{http.MethodPost, "/api/users/me/payout-accounts", "payout_account.added"},
		{http.MethodDelete, "/api/users/me/payment-methods/m1", "payout_account.removed"},
		{http.MethodPut, "/api/users/me/payment-methods/m1/default", "payout_account.made_default"},
		{http.MethodPost, "/api/users/me/payment-methods/m1/confirm", "payout_account.confirmed_by_code"},
		// Reads and asking for a code aren't changes.
		{http.MethodGet, "/api/users/me/payment-methods", ""},
		{http.MethodPost, "/api/users/me/payment-methods/m1/confirm-code", ""},
		{http.MethodPost, "/api/users/me/profile", ""},
	}
	for _, c := range cases {
		spec := auditSpecFor(c.method, c.path, splitPath(c.path))
		got := ""
		if spec != nil {
			got = spec.action
		}
		if got != c.want {
			t.Errorf("%s %s: action %q, want %q", c.method, c.path, got, c.want)
		}
	}
}

// The whole flow through the router: two accounts, a switch, a code, a
// removal. Each change is in the audit log, without the account number or
// the code.
func TestPayoutAccountChangesAreAuditedThroughTheRouter(t *testing.T) {
	t.Setenv("ENV", "development") // test-mode bank lookups, emailed codes previewed
	t.Setenv("S3_PRIVATE_BUCKET_NAME", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")
	t.Setenv("ALLOW_DEV_MOCK_PAYMENTS", "false")

	ctx := context.Background()
	auth := services.NewAuthService()
	seller, err := auth.SignUp(ctx, services.SignUpInput{Email: "audit-seller@example.com", Password: "test-pass-123", Name: "Ada Obi", Role: db.RoleSeller})
	if err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	auth.UsersByID[seller.ID].KYCStatus = db.KYCApproved
	auth.UsersByID[seller.ID].LegalName = "ADA OBI"
	auth.Mu.Unlock()
	other, _ := auth.SignUp(ctx, services.SignUpInput{Email: "audit-other@example.com", Password: "test-pass-123", Name: "Chidi Obi", Role: db.RoleSeller})
	tokens := middleware.NewAuthMiddleware("payout-audit-secret")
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
	payments := services.NewPaymentService("", escrow, orders, auth)
	authHandler := handlers.NewAuthHandler(auth, tokens)
	router := NewRouter(
		authHandler, handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(kyc), handlers.NewListingHandler(listings), handlers.NewOrderHandler(orders),
		handlers.NewEscrowHandler(escrow), handlers.NewPaymentHandler(payments).WithMailer(authHandler), handlers.NewDisputeHandler(disputes),
		handlers.NewAdminHandler(disputes, services.NewModerationService(auth, disputes, orders, kyc), handlers.NewMediaHandler()),
		handlers.NewNotificationHandler(services.NewNotificationService()), tokens, handlers.NewMediaHandler(),
	)
	auditLog := services.NewMemoryAuditStore()
	router.SetAuditStore(auditLog)

	call := func(as *db.User, method, path, body string) map[string]interface{} {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token(as))
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		out := map[string]interface{}{"status": float64(rec.Code)}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		out["status"] = float64(rec.Code)
		return out
	}
	data := func(res map[string]interface{}) map[string]interface{} {
		d, _ := res["data"].(map[string]interface{})
		return d
	}

	first := data(call(seller, http.MethodPost, "/api/users/me/payout-accounts", `{"accountNumber":"0123456789","bankCode":"058"}`))
	second := data(call(seller, http.MethodPost, "/api/users/me/payout-accounts", `{"accountNumber":"0123459999","bankCode":"058"}`))
	if first["trustedAt"] == nil || first["payoutHoldUntil"] != nil || second["trustedAt"] != nil || second["payoutHoldUntil"] == nil {
		t.Fatalf("first %v, second %v", first, second)
	}
	secondID := second["id"].(string)
	if res := call(seller, http.MethodPut, "/api/users/me/payment-methods/"+secondID+"/default", ""); res["status"] != float64(200) {
		t.Fatalf("default = %v", res)
	}
	// Someone else can't get or use a code for this account.
	if res := call(other, http.MethodPost, "/api/users/me/payment-methods/"+secondID+"/confirm-code", ""); res["status"] != float64(404) {
		t.Fatalf("other user's code = %v", res)
	}
	sent := data(call(seller, http.MethodPost, "/api/users/me/payment-methods/"+secondID+"/confirm-code", ""))
	code, _ := sent["codePreview"].(string)
	if len(code) != 6 {
		t.Fatalf("code response = %v", sent)
	}
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	if res := call(seller, http.MethodPost, "/api/users/me/payment-methods/"+secondID+"/confirm", `{"code":"`+wrong+`"}`); res["status"] != float64(400) {
		t.Fatalf("wrong code = %v", res)
	}
	confirmed := call(seller, http.MethodPost, "/api/users/me/payment-methods/"+secondID+"/confirm", `{"code":"`+code+`"}`)
	if confirmed["status"] != float64(200) || data(confirmed)["trustedAt"] == nil || data(confirmed)["payoutHoldUntil"] != nil {
		t.Fatalf("confirm = %v", confirmed)
	}
	removed := call(seller, http.MethodDelete, "/api/users/me/payment-methods/"+secondID, "")
	if data(removed)["promotedDefaultId"] != first["id"] {
		t.Fatalf("remove = %v", removed)
	}

	entries, _ := auditLog.ListAuditEntries(ctx, db.AuditFilter{})
	got := map[string]db.AuditEntry{}
	for _, e := range entries {
		got[e.Action] = e
		if e.ActorID != seller.ID || e.TargetType != "payout_account" {
			t.Errorf("entry = %+v", e)
		}
		for k, v := range e.Details {
			if s, _ := v.(string); strings.Contains(s, "0123") || strings.Contains(s, code) || strings.EqualFold(k, "accountNumber") || k == "code" {
				t.Errorf("%s kept a secret: %s=%v", e.Action, k, v)
			}
		}
	}
	if len(entries) != 5 {
		t.Fatalf("audit entries = %d (%v), want 2 added, default, confirmed, removed", len(entries), got)
	}
	if got["payout_account.added"].TargetID == "" || got["payout_account.made_default"].TargetID != secondID ||
		got["payout_account.confirmed_by_code"].TargetID != secondID || got["payout_account.removed"].TargetID != secondID ||
		got["payout_account.removed"].Details["promotedDefaultId"] != first["id"] {
		t.Fatalf("audit = %+v", got)
	}
}
