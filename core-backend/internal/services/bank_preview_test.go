package services

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The account-name preview uses the same lookup as saving the account: an
// account Paystack can't find is an error, never a made-up name.
func TestBankPreviewNeverInventsAName(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	notFound := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = w.Write([]byte(`{"status":false,"message":"Could not resolve account name"}`))
	}))
	t.Cleanup(notFound.Close)
	payments := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth, PaymentServiceConfig{PaystackAPIBaseURL: notFound.URL})
	res, err := payments.ResolveBankAccount(context.Background(), f.seller.ID, NUBANResolutionInput{AccountNumber: "1234567890", BankCode: "999992"})
	if err == nil {
		t.Fatalf("preview = %+v, want an error", res)
	}

	// Found: the name Paystack gives.
	res, err = f.payments.ResolveBankAccount(context.Background(), f.seller.ID, NUBANResolutionInput{AccountNumber: "0123456789", BankCode: "058"})
	if err != nil || res.AccountName != "ADA OBI" || res.Provider != "paystack_nip_live" {
		t.Fatalf("preview = %+v, %v", res, err)
	}
}
