package courier

import (
	"context"
	"io"
	"net/http"
	"strings"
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

var formStates = []string{
	"Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River",
	"Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano",
	"Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo",
	"Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara",
}

func TestEveryFormStateMapsToTerminalName(t *testing.T) {
	_, term := newFakeTerminal(t) // no /states handler: the static table is used
	for _, s := range formStates {
		got, err := term.terminalState(context.Background(), s)
		if err != nil || got == "" {
			t.Errorf("%q: %q, %v", s, got, err)
		}
		if s != "FCT" && got != s {
			t.Errorf("%q should keep its name, got %q", s, got)
		}
	}
	for _, alias := range []string{"FCT", "Abuja", "abuja", "Federal Capital Territory", "FCT, Abuja", "Abuja FCT", " fct "} {
		if got, err := term.terminalState(context.Background(), alias); err != nil || got != "Abuja Federal Capital Territory" {
			t.Errorf("alias %q: %q, %v", alias, got, err)
		}
	}
	for s, want := range map[string]string{"Lagos State": "Lagos", "nassarawa": "Nasarawa", "akwa-ibom": "Akwa Ibom", "CROSS RIVER STATE": "Cross River"} {
		if got, err := term.terminalState(context.Background(), s); err != nil || got != want {
			t.Errorf("%q: %q, %v", s, got, err)
		}
	}
	if _, err := term.terminalState(context.Background(), "Narnia"); err == nil {
		t.Error("an unknown state should be refused")
	}
}

func TestStatesReadFromTerminalOnceAndPreferred(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /states", `{"status":true,"data":[{"name":"Lagos"},{"name":"Federal Capital Territory"},{"name":"Nassarawa"}]}`)
	for i := 0; i < 2; i++ {
		if got, _ := term.terminalState(context.Background(), "FCT"); got != "Federal Capital Territory" {
			t.Errorf("FCT: %q", got)
		}
		if got, _ := term.terminalState(context.Background(), "Nasarawa"); got != "Nassarawa" {
			t.Errorf("Nasarawa: %q", got)
		}
	}
	if n := f.count("GET /states"); n != 1 {
		t.Errorf("states read %d times, want once", n)
	}
	if _, err := term.terminalState(context.Background(), "Kano"); err == nil {
		t.Error("a state missing from Terminal's list should be refused")
	}
}

func TestStatesFetchFailureFallsBackAndRetries(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.handlers["GET /states"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, `{"status":false,"message":"down"}`)
	}
	if got, err := term.terminalState(context.Background(), "FCT"); err != nil || got != "Abuja Federal Capital Territory" {
		t.Errorf("fallback: %q, %v", got, err)
	}
	f.on("GET /states", `{"status":true,"data":[{"name":"FCT Abuja"}]}`)
	if got, _ := term.terminalState(context.Background(), "Abuja"); got != "FCT Abuja" {
		t.Errorf("after recovery: %q", got)
	}
}

func TestQuoteSendsTerminalStateNames(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("GET /states", `{"status":true,"data":[{"name":"Lagos"},{"name":"Abuja Federal Capital Territory"}]}`)
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[{"rate_id":"RT-1","amount":3000,"currency":"NGN"}]}`)
	_, err := term.Quote(context.Background(), QuoteRequest{
		Pickup:   Address{FirstName: "A", Line1: "1 A St", City: "Ikeja", State: "Lagos"},
		Delivery: Address{FirstName: "B", Line1: "2 B St", City: "Wuse", State: "FCT"},
		Parcel:   Parcel{Name: "Phone", Description: "Phone", Value: 1000, WeightKg: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	body := f.bodies["POST /rates/shipment/quotes"]
	if got := body["delivery_address"].(map[string]any)["state"]; got != "Abuja Federal Capital Territory" {
		t.Errorf("delivery state = %v", got)
	}
	if got := body["pickup_address"].(map[string]any)["state"]; got != "Lagos" {
		t.Errorf("pickup state = %v", got)
	}
	// An unmatched state fails the quote with a loggable, value-free reason.
	_, err = term.Quote(context.Background(), QuoteRequest{Pickup: Address{State: "Lagos"}, Delivery: Address{State: "Narnia"}})
	if got := Describe(err); !strings.HasPrefix(got, "step=delivery_state reason=") || strings.Contains(got, "Narnia") {
		t.Errorf("Describe = %s", got)
	}
}
