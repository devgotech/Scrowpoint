package courier

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestMatchCity(t *testing.T) {
	lagos := map[string]string{}
	for _, n := range []string{"Lagos", "Lekki", "Ikeja", "Victoria Island", "Ajah", "Ikoyi"} {
		lagos[cityKey(n)] = n
	}
	cases := []struct{ city, area, want string }{
		{"lekki", "", "Lekki"},                      // case
		{"Victoria-Island", "", "Victoria Island"},  // punctuation
		{"Lekki Phase 1", "Lekki Phase 1", "Lekki"}, // named inside
		{"Lagos", "Ikeja GRA", "Lagos"},             // typed city first
		{"Somewhere", "Ikoyi", "Ikoyi"},             // the area line
		{"Somewhere", "Nowhere", "Lagos"},           // the state's main city
	}
	for _, c := range cases {
		if got, err := matchCity(lagos, "Lagos", c.city, c.area); err != nil || got != c.want {
			t.Errorf("%q/%q = %q %v, want %q", c.city, c.area, got, err, c.want)
		}
	}
	fct := map[string]string{cityKey("Abuja"): "Abuja", cityKey("Gwagwalada"): "Gwagwalada"}
	if got, _ := matchCity(fct, "Abuja Federal Capital Territory", "Wuse 2", ""); got != "Abuja" {
		t.Errorf("FCT fallback = %q", got)
	}
	if _, err := matchCity(map[string]string{"kano": "Kano"}, "Lagos", "Narnia", ""); err == nil || strings.Contains(Describe(err), "Narnia") {
		t.Errorf("no match: %v", err)
	}
}

func TestQuoteSendsTerminalCityNames(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("GET /states", `{"status":true,"data":[{"name":"Lagos","isoCode":"LA"},{"name":"Abuja Federal Capital Territory","isoCode":"FC"}]}`)
	f.handlers["GET /cities"] = func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("state_code") {
		case "LA":
			_, _ = w.Write([]byte(`{"status":true,"data":[{"name":"Lagos"},{"name":"Lekki"}]}`))
		case "FC":
			_, _ = w.Write([]byte(`{"status":true,"data":[{"name":"Abuja"}]}`))
		default:
			w.WriteHeader(http.StatusBadRequest)
		}
	}
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[{"rate_id":"RT-1","amount":3000,"currency":"NGN"}]}`)
	req := QuoteRequest{
		Pickup:   Address{FirstName: "A", Line1: "1 A St", City: "Lekki Phase 1", State: "Lagos"},
		Delivery: Address{FirstName: "B", Line1: "2 B St", City: "Wuse 2", State: "FCT"},
		Parcel:   Parcel{Name: "Phone", Description: "Phone", Value: 1000, WeightKg: 1},
	}
	for i := 0; i < 2; i++ {
		if _, err := term.Quote(context.Background(), req); err != nil {
			t.Fatal(err)
		}
	}
	body := f.bodies["POST /rates/shipment/quotes"]
	if got := body["pickup_address"].(map[string]any)["city"]; got != "Lekki" {
		t.Errorf("pickup city = %v", got)
	}
	if got := body["delivery_address"].(map[string]any)["city"]; got != "Abuja" {
		t.Errorf("delivery city = %v", got)
	}
	if n := f.count("GET /cities"); n != 2 {
		t.Errorf("cities read %d times, want once per state", n)
	}
}

// Without Terminal's city list (or a state code), the city goes as typed.
func TestQuoteCityAsTypedWithoutList(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("GET /states", `{"status":true,"data":[{"name":"Lagos"}]}`)
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[{"rate_id":"RT-1","amount":3000,"currency":"NGN"}]}`)
	_, err := term.Quote(context.Background(), QuoteRequest{
		Pickup:   Address{FirstName: "A", Line1: "1 A St", City: "Ikeja", State: "Lagos"},
		Delivery: Address{FirstName: "B", Line1: "2 B St", City: "Lekki Phase 1", State: "Lagos"},
		Parcel:   Parcel{Name: "Phone", Description: "Phone", Value: 1000, WeightKg: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := f.bodies["POST /rates/shipment/quotes"]["delivery_address"].(map[string]any)["city"]; got != "Lekki Phase 1" {
		t.Errorf("city = %v", got)
	}
}
