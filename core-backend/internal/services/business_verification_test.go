package services

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestNormalizeCACNumber(t *testing.T) {
	for in, want := range map[string]string{
		"RC 1234567": "1234567",
		"rc1234567":  "1234567",
		"BN 3456789": "3456789",
		"IT-12345":   "12345",
		" 7654321 ":  "7654321",
		"RC. 765432": "765432",
		"RCNO 12345": "12345",
	} {
		if got := normalizeCACNumber(in); got != want {
			t.Errorf("normalizeCACNumber(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestBusinessNamesMatch(t *testing.T) {
	cases := []struct {
		registered, account string
		want                bool
	}{
		{"CHIDI TECH ENTERPRISES", "CHIDI TECH ENTERPRISES", true},
		{"CHIDI TECH ENTERPRISES", "Chidi Tech Enterprises Nig. Ltd", true},
		{"GADGET HUB NIGERIA LIMITED", "GADGET HUB LTD", true},
		{"GADGET HUB NIGERIA LIMITED", "GADGET HUB", true},
		{"ADEOLA GADGETS AND ACCESSORIES LIMITED", "ADEOLA GADGETS AND ACCESS", false},
		{"ADEOLA GADGETS AND ACCESSORIES LIMITED", "ADEOLA GADGETS", true}, // cut short by the bank
		{"CHIDI TECH ENTERPRISES", "CHIDI OBI", false},
		{"CHIDI TECH ENTERPRISES", "CHIDI", false},
		{"CHIDI TECH ENTERPRISES", "OTHER TECH ENTERPRISES", false},
	}
	for _, c := range cases {
		if got := BusinessNamesMatch(c.registered, c.account); got != c.want {
			t.Errorf("BusinessNamesMatch(%q, %q) = %v, want %v", c.registered, c.account, got, c.want)
		}
	}
}

// fakeSmileKYB answers Smile ID's business verification with a result code
// and the people CAC lists.
func fakeSmileKYB(t *testing.T, code string, people ...string) (*SmileIDClient, *[]map[string]any) {
	t.Helper()
	var requests []map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/business_verification" {
			http.NotFound(w, r)
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		requests = append(requests, body)
		directors := []map[string]any{}
		for _, p := range people {
			directors = append(directors, map[string]any{"name": p, "occupation": "DIRECTOR"})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"SmileJobID": "0000001927", "ResultCode": code, "ResultText": "Business Verified",
			"company_information": map[string]any{"legal_name": "Gadget Hub Nigeria Limited", "registration_number": body["id_number"]},
			"directors":           directors,
			"proprietors":         []any{},
			"beneficial_owners":   []map[string]any{{"name": "Holding Co", "shareholder_type": "Corporate"}},
		})
	}))
	t.Cleanup(server.Close)
	client := NewSmileIDClient("partner-1", "api-key", SmileIDClientConfig{APIBaseURL: server.URL})
	return client, &requests
}

func TestVerifyBusinessWithCAC(t *testing.T) {
	t.Setenv("ENV", "development")
	ctx := context.Background()

	// Listed as a director: verified with CAC's registered name.
	service, _ := paymentTestFixture("test-secret")
	client, requests := fakeSmileKYB(t, "1012", "Ada Obi", "Bayo Ade")
	service.SetSmileID(client)
	seller := verifiedSeller(t, service, "ada@example.com", "Ada Obi")
	b, err := service.VerifyBusiness(ctx, seller.ID, VerifyBusinessInput{BusinessType: "co", RegistrationNumber: "RC 1234567", BusinessName: "Gadget Hub"})
	if err != nil {
		t.Fatal(err)
	}
	if b.Status != db.BusinessVerified || b.BusinessName != "GADGET HUB NIGERIA LIMITED" || b.Source != "smile_id" || len(b.People) != 2 {
		t.Fatalf("business = %+v", b)
	}
	req := (*requests)[0]
	params, _ := req["partner_params"].(map[string]any)
	if req["id_number"] != "1234567" || req["business_type"] != "co" || req["id_type"] != "BUSINESS_REGISTRATION" ||
		req["country"] != "NG" || req["signature"] == "" || params["job_type"] != float64(7) {
		t.Fatalf("Smile ID request = %+v", req)
	}
	if _, err := service.VerifyBusiness(ctx, seller.ID, VerifyBusinessInput{BusinessType: "co", RegistrationNumber: "RC 1234567", BusinessName: "Gadget Hub"}); !errors.Is(err, ErrBusinessAlreadyDone) {
		t.Fatalf("second verification = %v", err)
	}

	// Not listed: held for an admin, who approves it.
	service2, _ := paymentTestFixture("test-secret")
	client2, _ := fakeSmileKYB(t, "1012", "Bayo Ade")
	service2.SetSmileID(client2)
	other := verifiedSeller(t, service2, "chidi@example.com", "Chidi Obi")
	held, err := service2.VerifyBusiness(ctx, other.ID, VerifyBusinessInput{BusinessType: "co", RegistrationNumber: "1234567", BusinessName: "Gadget Hub"})
	if err != nil || held.Status != db.BusinessReview {
		t.Fatalf("held = %+v, %v", held, err)
	}
	if list := service2.ListBusinessesForReview(ctx); len(list) != 1 || list[0].LegalName != "CHIDI OBI" {
		t.Fatalf("review list = %+v", list)
	}
	if _, err := service2.ReviewBusiness(ctx, other.ID, held.ID, true, "Gadget Hub Nig Ltd", "Checked on CAC"); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("a staff member reviewing their own business = %v, want the self-review refusal", err)
	}
	reviewer := uuid.New()
	if _, err := service2.ReviewBusiness(ctx, reviewer, held.ID, true, "", "no"); err == nil {
		t.Fatal("approved without a reason")
	}
	approved, err := service2.ReviewBusiness(ctx, reviewer, held.ID, true, "Gadget Hub Nig Ltd", "CAC search shows Chidi Obi as director")
	if err != nil || approved.Status != db.BusinessVerified || approved.BusinessName != "GADGET HUB NIG LTD" || approved.Source != "admin" {
		t.Fatalf("approved = %+v, %v", approved, err)
	}

	// Not found at CAC: an error, nothing saved.
	service3, _ := paymentTestFixture("test-secret")
	client3, _ := fakeSmileKYB(t, "1013")
	service3.SetSmileID(client3)
	third := verifiedSeller(t, service3, "femi@example.com", "Femi Ola")
	if _, err := service3.VerifyBusiness(ctx, third.ID, VerifyBusinessInput{BusinessType: "bn", RegistrationNumber: "BN 3456789", BusinessName: "Femi Phones"}); !errors.Is(err, ErrBusinessNotFound) {
		t.Fatalf("not found = %v", err)
	}
	if service3.BusinessForUser(third.ID) != nil {
		t.Fatal("saved a business CAC doesn't know")
	}

	// CAC unavailable (or the product not enabled): held for an admin.
	service4, _ := paymentTestFixture("test-secret")
	client4, _ := fakeSmileKYB(t, "1016")
	service4.SetSmileID(client4)
	fourth := verifiedSeller(t, service4, "tolu@example.com", "Tolu Ade")
	if b, err := service4.VerifyBusiness(ctx, fourth.ID, VerifyBusinessInput{BusinessType: "bn", RegistrationNumber: "3456789", BusinessName: "Tolu Phones"}); err != nil || b.Status != db.BusinessReview || b.BusinessName != "TOLU PHONES" {
		t.Fatalf("unavailable = %+v, %v", b, err)
	}

	// Bad input.
	if _, err := service4.VerifyBusiness(ctx, fourth.ID, VerifyBusinessInput{BusinessType: "xx", RegistrationNumber: "1", BusinessName: "Tolu"}); err == nil {
		t.Fatal("accepted an unknown business type")
	}
}

func TestBusinessPayoutAccounts(t *testing.T) {
	t.Setenv("ENV", "development")
	ctx := context.Background()
	service, _ := paymentTestFixture("test-secret") // no live key: test-mode bank lookups
	seller := verifiedSeller(t, service, "ada@example.com", "Ada Obi")

	// A business account needs a verified business first.
	if _, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058", AccountType: "business"}); !errors.Is(err, ErrBusinessNotVerified) {
		t.Fatalf("business account before verification = %v", err)
	}
	// Without Smile ID outside production, a business is verified as entered.
	b, err := service.VerifyBusiness(ctx, seller.ID, VerifyBusinessInput{BusinessType: "bn", RegistrationNumber: "BN 3456789", BusinessName: "Ada Gadgets Enterprises"})
	if err != nil || b.Status != db.BusinessVerified || b.Source != "test" {
		t.Fatalf("test-mode business = %+v, %v", b, err)
	}
	// In the business's name: matched, marked business.
	acc, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058", AccountType: "business"})
	if err != nil || acc.NameMatchStatus != PayoutNameMatched || acc.AccountType != PayoutAccountBusiness || acc.AccountName != "ADA GADGETS ENTERPRISES" {
		t.Fatalf("business account = %+v, %v", acc, err)
	}
	// Someone else's name: held for review.
	held, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: testMismatchAccount, BankCode: "058", AccountType: "business"})
	if err != nil || held.NameMatchStatus != PayoutNameReview {
		t.Fatalf("mismatched business account = %+v, %v", held, err)
	}
	if list := service.ListPayoutAccountsForReview(ctx); len(list) != 1 || list[0].Business == nil || list[0].Business.BusinessName != "ADA GADGETS ENTERPRISES" {
		t.Fatalf("review list = %+v", list)
	}
	// Personal accounts work as before.
	personal, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "1123456789", BankCode: "044"})
	if err != nil || personal.NameMatchStatus != PayoutNameMatched || personal.AccountType != PayoutAccountPersonal {
		t.Fatalf("personal account = %+v, %v", personal, err)
	}
	if _, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "2123456789", BankCode: "044", AccountType: "joint"}); err == nil {
		t.Fatal("accepted an unknown account type")
	}

	// A business held for review doesn't unlock business accounts.
	other := verifiedSeller(t, service, "chidi@example.com", "Chidi Obi")
	if b, err := service.VerifyBusiness(ctx, other.ID, VerifyBusinessInput{BusinessType: "co", RegistrationNumber: testUnlistedCACNumber, BusinessName: "Chidi Tech Ltd"}); err != nil || b.Status != db.BusinessReview {
		t.Fatalf("unlisted = %+v, %v", b, err)
	}
	if _, err := service.AddPayoutAccount(ctx, other.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058", AccountType: "business"}); !errors.Is(err, ErrBusinessNotVerified) {
		t.Fatalf("business account while in review = %v", err)
	}
}

// In production without Smile ID, every business goes to an admin.
func TestVerifyBusinessProductionWithoutSmileID(t *testing.T) {
	t.Setenv("ENV", "production")
	service, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, service, "ada@example.com", "Ada Obi")
	b, err := service.VerifyBusiness(context.Background(), seller.ID, VerifyBusinessInput{BusinessType: "co", RegistrationNumber: "RC 1234567", BusinessName: "Gadget Hub Ltd"})
	if err != nil || b.Status != db.BusinessReview || b.Source != "" {
		t.Fatalf("business = %+v, %v", b, err)
	}
}
