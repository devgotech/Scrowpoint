package db

import "testing"

func TestCalculateEscrowQuoteUsesFeeTiersAndCurrencyDefault(t *testing.T) {
	tests := []struct {
		name         string
		price        float64
		currency     string
		wantRate     float64
		wantFee      float64
		wantTotal    float64
		wantCurrency string
	}{
		// Naira totals include Paystack's processing fee (PaystackFee).
		{name: "entry tier", price: 100000, wantRate: .05, wantFee: 5000, wantTotal: 106701, wantCurrency: "NGN"},
		{name: "standard tier", price: 200000, currency: "USD", wantRate: .025, wantFee: 5000, wantTotal: 205000, wantCurrency: "USD"},
		{name: "high volume tier", price: 1000000, wantRate: .015, wantFee: 15000, wantTotal: 1017000, wantCurrency: "NGN"},
		{name: "rounds to cents", price: 123.456, wantRate: .05, wantFee: 6.17, wantTotal: 131.63, wantCurrency: "NGN"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			quote, err := CalculateEscrowQuote(test.price, test.currency)
			if err != nil {
				t.Fatalf("CalculateEscrowQuote returned error: %v", err)
			}
			if quote.FeeTierRate != test.wantRate || quote.PlatformFee != test.wantFee ||
				quote.TotalDue != test.wantTotal || quote.Currency != test.wantCurrency {
				t.Errorf("quote = %+v, want rate=%v fee=%v total=%v currency=%q",
					quote, test.wantRate, test.wantFee, test.wantTotal, test.wantCurrency)
			}
		})
	}
}

func TestPaystackFeeCoversItself(t *testing.T) {
	// What Paystack keeps from a naira charge.
	paystackTakes := func(charge float64) float64 {
		fee := charge * 0.015
		if charge >= 2500 {
			fee += 100
		}
		if fee > 2000 {
			fee = 2000
		}
		return fee
	}
	for _, amount := range []float64{500, 2400, 2463, 2500, 10000, 105000, 125000, 205000, 1015000} {
		fee := PaystackFee(amount, "NGN")
		left := amount + fee - paystackTakes(amount+fee)
		// What's left covers the amount, and the fee is no more than a naira over.
		if left < amount || left-amount > 1 {
			t.Errorf("PaystackFee(%v) = %v: after Paystack's fee %v is left", amount, fee, left)
		}
	}
	if got := PaystackFee(205000, "NGN"); got != 2000 {
		t.Errorf("PaystackFee(205000) = %v, want the ₦2,000 cap", got)
	}
	if got := PaystackFee(105000, "NGN"); got != 1701 {
		t.Errorf("PaystackFee(105000) = %v, want 1701", got)
	}
	if got := PaystackFee(205000, "USD"); got != 0 {
		t.Errorf("PaystackFee for USD = %v, want 0", got)
	}
}

func TestCalculateEscrowQuoteRejectsNonPositivePrice(t *testing.T) {
	for _, price := range []float64{0, -0.01} {
		if _, err := CalculateEscrowQuote(price, "NGN"); err == nil {
			t.Errorf("CalculateEscrowQuote(%v) accepted a non-positive price", price)
		}
	}
}

func TestValidateStateTransition(t *testing.T) {
	tests := []struct {
		name    string
		current EscrowState
		next    EscrowState
		wantErr bool
	}{
		{name: "created to payment pending", current: EscrowStateCreated, next: EscrowStatePendingPayment},
		{name: "inspection to dispute", current: EscrowStateInspectionPeriod, next: EscrowStateDisputed},
		{name: "completed is terminal", current: EscrowStateCompleted, next: EscrowStateRefunded, wantErr: true},
		{name: "unknown current state", current: "unknown", next: EscrowStateFundsHeld, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := ValidateStateTransition(test.current, test.next)
			if (err != nil) != test.wantErr {
				t.Fatalf("ValidateStateTransition(%q, %q) error = %v, wantErr=%v",
					test.current, test.next, err, test.wantErr)
			}
		})
	}
}

func TestGenerateSKU(t *testing.T) {
	got := GenerateSKU(" smartphone ", " Apple ", "iPhone 14 Pro", " 256GB ", ConditionGood)
	want := "PHN-APPLE-IPHONE14PRO-256GB-GOOD"
	if got != want {
		t.Errorf("GenerateSKU() = %q, want %q", got, want)
	}
}

func TestCancelPendingTransitions(t *testing.T) {
	allowed := map[[2]EscrowState]bool{
		{EscrowStateFundsHeld, EscrowStateCancelPending}: true,
		{EscrowStateCancelPending, EscrowStateRefunded}:  true,
		{EscrowStateCancelPending, EscrowStateInTransit}: true,
		{EscrowStateCancelPending, EscrowStateDisputed}:  false,
		{EscrowStateCancelPending, EscrowStateCompleted}: false,
		{EscrowStateInTransit, EscrowStateCancelPending}: false,
		{EscrowStateCreated, EscrowStateCancelPending}:   false,
		{EscrowStateCancelPending, EscrowStateFundsHeld}: false,
	}
	for pair, ok := range allowed {
		if err := ValidateStateTransition(pair[0], pair[1]); (err == nil) != ok {
			t.Errorf("%s -> %s: err %v, want allowed %v", pair[0], pair[1], err, ok)
		}
	}
}
