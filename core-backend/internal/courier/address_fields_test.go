package courier

import (
	"context"
	"testing"
)

func TestContactEmailFallbackOrder(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	cases := []struct {
		name string
		env  map[string]string
		want string
	}{
		{"courier address wins", map[string]string{"COURIER_CONTACT_EMAIL": " couriers@x.test ", "SUPPORT_INBOX_EMAIL": "help@x.test"}, "couriers@x.test"},
		{"then support inbox", map[string]string{"SUPPORT_INBOX_EMAIL": "help@x.test"}, "help@x.test"},
		{"then the default", map[string]string{"COURIER_CONTACT_EMAIL": "  "}, "support@scrowpoint.com"},
	}
	for _, c := range cases {
		if got := ContactEmailFromEnv(env(c.env)); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
	t.Setenv("COURIER_CONTACT_EMAIL", "couriers@x.test")
	if got := ConfigFromEnv().ContactEmail; got != "couriers@x.test" {
		t.Errorf("ConfigFromEnv contact email = %q", got)
	}
}

func TestPostcodeFor(t *testing.T) {
	if got := PostcodeFor(" 101233 ", "Rivers"); got != "101233" {
		t.Errorf("given postcode not used: %q", got)
	}
	for state, want := range map[string]string{"Lagos": "100001", "Lagos State": "100001", "FCT": "900001", "Abuja": "900001", "rivers": "500001", "Enugu": "400001", "Imo": "460001"} {
		if got := PostcodeFor("", state); got != want {
			t.Errorf("state %q: got %q, want %q", state, got, want)
		}
	}
	for _, state := range []string{"Kano", "Zamfara", "", "Narnia"} {
		if got := PostcodeFor("", state); got != GenericPostcode {
			t.Errorf("state %q: got %q, want generic %q", state, got, GenericPostcode)
		}
	}
}

func TestToTAddressAlwaysHasRequiredFields(t *testing.T) {
	bare := Address{FirstName: "Ada", Phone: "08051234567", Line1: "4 Aminu Kano Crescent", City: "Wuse", State: "FCT"}
	got := toTAddress(bare, "")
	if got.Line2 != "Wuse" || got.Email != DefaultContactEmail || got.Zip != "900001" {
		t.Errorf("fallbacks: %+v", got)
	}
	if got.Phone != "+2348051234567" {
		t.Errorf("phone should stay the user's: %q", got.Phone)
	}
	full := Address{FirstName: "Ada", Email: "someone@private.test", Line1: "1 A St", Line2: "Lekki Phase 1", City: "Lekki", State: "Lagos", Postcode: "106104"}
	got = toTAddress(full, "couriers@x.test")
	if got.Line2 != "Lekki Phase 1" || got.Zip != "106104" || got.Email != "couriers@x.test" {
		t.Errorf("given values: %+v", got)
	}
	if g := toTAddress(Address{City: "Kano", State: "Kano"}, "x@y.test"); g.Zip != GenericPostcode {
		t.Errorf("unknown state zip %q", g.Zip)
	}
}

func TestQuoteSendsRequiredFieldsOnBothAddresses(t *testing.T) {
	f, term := newFakeTerminal(t)
	term.contactEmail = "couriers@x.test"
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[]}`)
	req := testQuoteRequest()
	_, _ = term.Quote(context.Background(), req) // no rates is fine; the body is what we check
	body := f.bodies["POST /rates/shipment/quotes"]
	for _, side := range []string{"pickup_address", "delivery_address"} {
		a, _ := body[side].(map[string]any)
		for _, k := range []string{"line2", "email", "zip"} {
			if s, _ := a[k].(string); s == "" {
				t.Errorf("%s.%s is empty: %v", side, k, a)
			}
		}
		if a["email"] != "couriers@x.test" {
			t.Errorf("%s email = %v", side, a["email"])
		}
	}
}
