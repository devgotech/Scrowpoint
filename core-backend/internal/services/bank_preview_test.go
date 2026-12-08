package services

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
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

// A failed lookup says what really went wrong: Paystack's test-mode daily
// limit, a rate limit or an outage is not "we couldn't find that account".
// A name found once is reused, so the preview and saving cost one lookup.
func TestBankLookupErrorsAndReuse(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	var calls atomic.Int32
	status, message := http.StatusOK, ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if status == http.StatusOK {
			_, _ = w.Write([]byte(`{"status":true,"message":"ok","data":{"account_name":"ada obi"}}`))
			return
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"status":false,"message":"` + message + `"}`))
	}))
	t.Cleanup(server.Close)
	payments := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth, PaymentServiceConfig{PaystackAPIBaseURL: server.URL})
	ctx := context.Background()
	lookup := func(number string) error {
		_, err := payments.ResolveBankAccount(ctx, f.seller.ID, NUBANResolutionInput{AccountNumber: number, BankCode: "999992"})
		return err
	}

	cases := []struct {
		status  int
		message string
		want    error
	}{
		{http.StatusTooManyRequests, "Test mode daily limit of 3 live bank resolves exceeded. Use test bank codes 001 or upgrade to live mode.", ErrBankLookupTestLimit},
		{http.StatusTooManyRequests, "Too many requests", ErrBankLookupBusy},
		{http.StatusBadGateway, "Bank unavailable", ErrBankLookupUnavailable},
		{http.StatusUnprocessableEntity, "Could not resolve account name", ErrBankAccountNotFound},
	}
	for i, c := range cases {
		status, message = c.status, c.message
		if err := lookup("100000000" + string(rune('0'+i))); !errors.Is(err, c.want) {
			t.Errorf("HTTP %d %q: err = %v, want %v", c.status, c.message, err, c.want)
		}
	}

	// Found once, then reused: a second lookup of the same account doesn't call Paystack.
	status = http.StatusOK
	before := calls.Load()
	for range 2 {
		res, err := payments.ResolveBankAccount(ctx, f.seller.ID, NUBANResolutionInput{AccountNumber: "8100000000", BankCode: "999992"})
		if err != nil || res.AccountName != "ADA OBI" {
			t.Fatalf("lookup = %+v, %v", res, err)
		}
	}
	if got := calls.Load() - before; got != 1 {
		t.Fatalf("Paystack called %d times for the same account, want 1", got)
	}
	// A failure is never reused.
	status, message = http.StatusTooManyRequests, "Too many requests"
	if err := lookup("8100000001"); !errors.Is(err, ErrBankLookupBusy) {
		t.Fatalf("err = %v", err)
	}
	status = http.StatusOK
	if err := lookup("8100000001"); err != nil {
		t.Fatalf("after the limit cleared: %v", err)
	}
}
