package courier

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeTerminal is a stand-in for Terminal's API, answering in the shapes of
// https://docs.terminal.africa/tship.
type fakeTerminal struct {
	t        *testing.T
	mu       sync.Mutex
	calls    []string
	bodies   map[string]map[string]any
	handlers map[string]http.HandlerFunc
}

func newFakeTerminal(t *testing.T) (*fakeTerminal, *Terminal) {
	f := &fakeTerminal{t: t, bodies: map[string]map[string]any{}, handlers: map[string]http.HandlerFunc{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Bearer sk_test_key" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"status":false,"message":"Invalid key"}`)
			return
		}
		key := r.Method + " " + r.URL.Path
		f.mu.Lock()
		f.calls = append(f.calls, key)
		if r.Body != nil {
			var body map[string]any
			if json.NewDecoder(r.Body).Decode(&body) == nil {
				f.bodies[key] = body
			}
		}
		h := f.handlers[key]
		f.mu.Unlock()
		if h == nil {
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"status":false,"message":"Not found"}`)
			return
		}
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	term := NewTerminal("sk_test_key", "", srv.URL, srv.Client())
	term.now = func() time.Time { return time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC) }
	return f, term
}

func (f *fakeTerminal) on(key, body string) {
	f.handlers[key] = func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body)
	}
}

func (f *fakeTerminal) count(key string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, c := range f.calls {
		if c == key {
			n++
		}
	}
	return n
}

func testQuoteRequest() QuoteRequest {
	return QuoteRequest{
		Pickup:   Address{FirstName: "Tunde", LastName: "Bakare", Phone: "08031234567", Line1: "12 Allen Avenue", City: "Ikeja", State: "Lagos"},
		Delivery: Address{FirstName: "Ada", LastName: "Obi", Phone: "08051234567", Line1: "4 Aminu Kano Crescent", City: "Wuse", State: "FCT"},
		Parcel:   Parcel{Name: "Apple iPhone 14 Pro", Description: "Phone", WeightKg: 0.5, Value: 685000},
	}
}

const ratesBody = `{"status":true,"message":"Rates","data":[
 {"rate_id":"RT-1","amount":"6500","currency":"NGN","carrier_name":"GIG Logistics","carrier_reference":"CA-1","delivery_time":"2-3 days","pickup_address":"AD-P","delivery_address":{"address_id":"AD-D"},"parcel":"PC-1"},
 {"rate_id":"RT-2","amount":4200,"currency":"NGN","carrier_name":"DHL","delivery_time":"1 day","pickup_address":"AD-P","delivery_address":"AD-D","parcel":"PC-1","metadata":{"remote_area":{"expires_at":"2026-12-01T10:05:00Z"}}},
 {"rate_id":"RT-3","amount":5000,"currency":"USD","carrier_name":"Abroad"},
 {"rate_id":"RT-4","amount":5000,"currency":"NGN","carrier_name":"Used","used":true},
 {"rate_id":"","amount":5000,"carrier_name":"No id"},
 {"rate_id":"RT-6","amount":0,"carrier_name":"Free"}
]}`

func TestTerminalQuoteReadsRates(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("POST /rates/shipment/quotes", ratesBody)

	rates, err := term.Quote(context.Background(), testQuoteRequest())
	if err != nil {
		t.Fatal(err)
	}
	if len(rates) != 2 {
		t.Fatalf("rates = %+v, want the 2 bookable NGN ones", rates)
	}
	gig, dhl := rates[0], rates[1]
	if gig.ID != "RT-1" || gig.Amount != 6500 || gig.CourierName != "GIG Logistics" || gig.CourierRef != "CA-1" ||
		gig.PickupAddressRef != "AD-P" || gig.DeliveryAddressRef != "AD-D" || gig.ParcelRef != "PC-1" {
		t.Errorf("first rate = %+v", gig)
	}
	now := term.now()
	if !gig.ExpiresAt.Equal(now.Add(RateLifetime)) {
		t.Errorf("rate expires %v, want %v", gig.ExpiresAt, now.Add(RateLifetime))
	}
	if want := time.Date(2026, 12, 1, 10, 5, 0, 0, time.UTC); !dhl.ExpiresAt.Equal(want) {
		t.Errorf("remote-area rate expires %v, want %v", dhl.ExpiresAt, want)
	}

	// The request: persisted, inline addresses, Nigerian phone in +234 form.
	body := f.bodies["POST /rates/shipment/quotes"]
	if body["persist_data"] != true || body["currency"] != "NGN" {
		t.Errorf("quote body = %v", body)
	}
	pickup, _ := body["pickup_address"].(map[string]any)
	if pickup["phone"] != "+2348031234567" || pickup["country"] != "NG" || pickup["city"] != "Ikeja" {
		t.Errorf("pickup address = %v", pickup)
	}

	// The packaging id is read once.
	if _, err := term.Quote(context.Background(), testQuoteRequest()); err != nil {
		t.Fatal(err)
	}
	if n := f.count("GET /packaging/default/terminal"); n != 1 {
		t.Errorf("packaging read %d times", n)
	}
}

func TestTerminalQuoteNoRates(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[]}`)
	if _, err := term.Quote(context.Background(), testQuoteRequest()); !errors.Is(err, ErrNoRates) {
		t.Fatalf("err = %v, want ErrNoRates", err)
	}
}

func TestTerminalErrors(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.handlers["POST /shipments/pickup"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}
	f.handlers["POST /shipments"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = io.WriteString(w, `{"status":false,"message":"Insufficient wallet balance"}`)
	}

	// A 5xx after a booking request may have booked: uncertain.
	if _, err := term.Book(context.Background(), "SH-1", "RT-1"); !errors.Is(err, ErrUncertain) {
		t.Errorf("book on 502: err = %v, want ErrUncertain", err)
	}
	// A 4xx is a plain refusal with Terminal's words.
	_, err := term.Prepare(context.Background(), PrepareRequest{OrderRef: "o", PickupAddressRef: "AD-P", DeliveryAddressRef: "AD-D", ParcelRef: "PC-1"})
	if err == nil || errors.Is(err, ErrUncertain) || !strings.Contains(err.Error(), "Insufficient wallet balance") {
		t.Errorf("prepare on 400: err = %v", err)
	}
	// Missing refs never reach Terminal.
	if _, err := term.Prepare(context.Background(), PrepareRequest{OrderRef: "o"}); err == nil {
		t.Error("prepare without refs succeeded")
	}
	// A path-changing id never reaches Terminal.
	if _, err := term.GetShipment(context.Background(), "../wallet"); err == nil {
		t.Error("unsafe shipment id accepted")
	}

	// A timeout on a booking is uncertain too.
	slow := NewTerminal("sk_test_key", "", "http://127.0.0.1:1", &http.Client{Timeout: 50 * time.Millisecond})
	if _, err := slow.Book(context.Background(), "SH-1", "RT-1"); !errors.Is(err, ErrUncertain) {
		t.Errorf("book with no answer: err = %v, want ErrUncertain", err)
	}
}

func TestTerminalPrepareBookTrackCancel(t *testing.T) {
	f, term := newFakeTerminal(t)
	f.on("POST /shipments", `{"status":true,"data":{"shipment_id":"SH-9","status":"draft"}}`)
	f.on("POST /shipments/pickup", `{"status":true,"data":{"shipment_id":"SH-9","status":"confirmed","extras":{"tracking_number":"GIG-77","tracking_url":"https://track.example/GIG-77","shipping_label_url":"http://insecure.example/label.pdf"}}}`)
	f.on("GET /shipments/SH-9", `{"status":true,"data":{"shipment_id":"SH-9","status":"in-transit","events":[{"created_at":"2026-12-02T09:00:00Z","status":"in-transit","description":"Left Lagos hub","location":"Lagos"}]}}`)
	f.on("POST /shipments/cancel", `{"status":true,"data":{"shipment_id":"SH-9","status":"canceled"}}`)

	id, err := term.Prepare(context.Background(), PrepareRequest{OrderRef: "order-1", PickupAddressRef: "AD-P", DeliveryAddressRef: "AD-D", ParcelRef: "PC-1"})
	if err != nil || id != "SH-9" {
		t.Fatalf("prepare = %q, %v", id, err)
	}
	if md, _ := f.bodies["POST /shipments"]["metadata"].(map[string]any); md["order_id"] != "order-1" {
		t.Errorf("shipment metadata = %v", f.bodies["POST /shipments"])
	}
	sh, err := term.Book(context.Background(), id, "RT-1")
	if err != nil {
		t.Fatal(err)
	}
	if sh.Status != StatusBooked || sh.TrackingNumber != "GIG-77" || sh.TrackingURL != "https://track.example/GIG-77" || sh.LabelURL != "" {
		t.Errorf("booked = %+v (a non-https label link must be dropped)", sh)
	}
	if b := f.bodies["POST /shipments/pickup"]; b["rate_id"] != "RT-1" || b["shipment_id"] != "SH-9" {
		t.Errorf("pickup body = %v", b)
	}
	got, err := term.GetShipment(context.Background(), id)
	if err != nil || got.Status != StatusInTransit || len(got.Events) != 1 || got.Events[0].Location != "Lagos" {
		t.Errorf("shipment = %+v, %v", got, err)
	}
	cancelled, err := term.Cancel(context.Background(), id)
	if err != nil || cancelled.Status != StatusCancelled {
		t.Errorf("cancel = %+v, %v", cancelled, err)
	}
}

func signed(secret, body string) http.Header {
	h := http.Header{}
	h.Set("X-Terminal-Signature", SignTerminal(secret, []byte(body)))
	return h
}

func TestTerminalWebhookSignature(t *testing.T) {
	term := NewTerminal("sk_test_key", "", "", nil)
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	body := `{"event_id":"EV-1","event":"pickup.completed","occurred_at":"2026-12-05T11:00:00Z","data":{"pickup_id":"PK-1","version":2,"shipment_ids":["SH-9"]}}`

	cases := []struct {
		name   string
		header http.Header
		body   string
		want   error
	}{
		{"valid", signed("sk_test_key", body), body, nil},
		{"wrong secret", signed("sk_other", body), body, ErrBadSignature},
		{"no signature", http.Header{}, body, ErrBadSignature},
		{"not hex", http.Header{"X-Terminal-Signature": []string{"zz"}}, body, ErrBadSignature},
		{"body changed", signed("sk_test_key", body), strings.Replace(body, "SH-9", "SH-8", 1), ErrBadSignature},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := term.ParseWebhook([]byte(tc.body), tc.header, now)
			if !errors.Is(err, tc.want) && !(tc.want == nil && err == nil) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}

	// A separate webhook secret replaces the key.
	own := NewTerminal("sk_test_key", "whsec_1", "", nil)
	if _, err := own.ParseWebhook([]byte(body), signed("whsec_1", body), now); err != nil {
		t.Errorf("own secret: %v", err)
	}
	if _, err := own.ParseWebhook([]byte(body), signed("sk_test_key", body), now); !errors.Is(err, ErrBadSignature) {
		t.Errorf("key used when a webhook secret is set: %v", err)
	}
}

func TestTerminalWebhookMapping(t *testing.T) {
	term := NewTerminal("sk_test_key", "", "", nil)
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	pickup := func(event string) string {
		return `{"event_id":"EV-` + event + `","event":"` + event + `","occurred_at":"2026-12-05T11:00:00Z","data":{"pickup_id":"PK-1","version":1,"shipment_ids":["SH-9"],"next_action":"drop_off"}}`
	}
	shipment := func(event, at string) string {
		return `{"event":"` + event + `","data":{"shipment_id":"SH-9","updated_at":"` + at + `","extras":{"tracking_number":"GIG-77","tracking_url":"https://track.example/GIG-77"},"events":[{"created_at":"2026-12-05T10:00:00Z","status":"in-transit","description":"Picked up"}]}}`
	}
	cases := []struct {
		body string
		want EventKind
	}{
		{pickup("pickup.completed"), EventPickedUp},
		{pickup("pickup.failed"), EventPickupFailed},
		{pickup("pickup.cancelled"), EventPickupCancelled},
		{pickup("pickup.scheduled"), EventUpdated},
		{shipment("shipment.in-transit", "2026-12-05T11:00:00Z"), EventPickedUp},
		{shipment("shipment.delivered", "2026-12-05T11:00:00Z"), EventDelivered},
		{shipment("shipment.returned", "2026-12-05T11:00:00Z"), EventReturned},
		{shipment("shipment.cancelled", "2026-12-05T11:00:00Z"), EventCancelled},
		// An update whose shipment has moved on is that step (Terminal's
		// sandbox sends pickups this way); one that hasn't is just an update.
		{shipment("shipment.tracking_updated", "2026-12-05T11:00:00Z"), EventUpdated},
		{shipment("shipment.something-new", "2026-12-05T11:00:00Z"), EventIgnored},
		{`{"event_id":"EV-x","event":"wallet.funded","data":{}}`, EventIgnored},
	}
	for _, tc := range cases {
		ev, err := term.ParseWebhook([]byte(tc.body), signed("sk_test_key", tc.body), now)
		if err != nil {
			t.Fatalf("%s: %v", tc.body, err)
		}
		if ev.Kind != tc.want {
			t.Errorf("%s: kind = %s, want %s", ev.Name, ev.Kind, tc.want)
		}
		if ev.Kind != EventIgnored && (len(ev.ShipmentIDs) != 1 || ev.ShipmentIDs[0] != "SH-9" || ev.Key == "") {
			t.Errorf("%s: event = %+v", ev.Name, ev)
		}
	}

	// Shipment events say how far the shipment has got, whatever their name.
	body0 := shipment("shipment.tracking_updated", "2026-12-05T11:00:00Z")
	ev0, _ := term.ParseWebhook([]byte(body0), signed("sk_test_key", body0), now)
	if ev0.Progress != EventPickedUp || ev0.ProgressAt.IsZero() {
		t.Errorf("progress = %q at %v", ev0.Progress, ev0.ProgressAt)
	}

	// Shipment events carry tracking; pickup events the next action.
	body := shipment("shipment.in-transit", "2026-12-05T11:00:00Z")
	ev, _ := term.ParseWebhook([]byte(body), signed("sk_test_key", body), now)
	if ev.TrackingNumber != "GIG-77" || ev.TrackingURL == "" || len(ev.Events) != 1 {
		t.Errorf("in-transit = %+v", ev)
	}
	body = pickup("pickup.failed")
	ev, _ = term.ParseWebhook([]byte(body), signed("sk_test_key", body), now)
	if ev.NextAction != "drop_off" || ev.Key != "EV-pickup.failed" {
		t.Errorf("pickup.failed = %+v", ev)
	}

	// The same delivery sent twice has the same key (for de-duplication);
	// a later update has another.
	a := shipment("shipment.delivered", "2026-12-05T11:00:00Z")
	b := shipment("shipment.delivered", "2026-12-05T11:30:00Z")
	evA, _ := term.ParseWebhook([]byte(a), signed("sk_test_key", a), now)
	evA2, _ := term.ParseWebhook([]byte(a), signed("sk_test_key", a), now)
	evB, _ := term.ParseWebhook([]byte(b), signed("sk_test_key", b), now)
	if evA.Key != evA2.Key || evA.Key == evB.Key {
		t.Errorf("keys: %q %q %q", evA.Key, evA2.Key, evB.Key)
	}
}

// Tracking lines with a status we don't know are read by their words, for
// collected and delivered only.
func TestTrackingLineWords(t *testing.T) {
	cases := map[string]string{
		"Shipment picked up":                     StatusInTransit,
		"Parcel collected by rider":              StatusInTransit,
		"Shipment delivered":                     StatusUnknown,
		"Shipment undelivered":                   StatusUnknown,
		"To be delivered tomorrow":               StatusUnknown,
		"Delivered to hub":                       StatusUnknown,
		"Awaiting pickup":                        StatusUnknown,
		"Scheduled to be picked up":              StatusUnknown,
		"Couldn't be collected":                  StatusUnknown,
		"Shipment not delivered":                 StatusUnknown,
		"Delivery attempt failed":                StatusUnknown,
		"Pickup attempt failed":                  StatusUnknown,
		"Shipment returned, delivered to sender": StatusUnknown,
		"Shipment arranged":                      StatusUnknown,
	}
	for words, want := range cases {
		if got := statusFromWords(words); got != want {
			t.Errorf("%q = %s, want %s", words, got, want)
		}
	}
	s := tShipment{ShipmentID: "SH-1", Status: "confirmed", Events: []tEvent{{Status: "picked", Description: "Shipment picked up"}}}
	if p, _ := s.shipment().Progress(); p != EventPickedUp {
		t.Errorf("progress = %q", p)
	}
	// Delivered only from a status; a returned or cancelled shipment has no step.
	words := tShipment{Status: "confirmed", Events: []tEvent{{Status: "x", Description: "Shipment delivered"}}}
	if p, _ := words.shipment().Progress(); p != "" {
		t.Errorf("delivered by words = %q", p)
	}
	returned := tShipment{Status: "returned", Events: []tEvent{{Status: "delivered", Description: "Delivered to origin"}}}
	if p, _ := returned.shipment().Progress(); p != "" {
		t.Errorf("returned = %q", p)
	}
	done := tShipment{Status: "delivered"}
	if p, _ := done.shipment().Progress(); p != EventDelivered {
		t.Errorf("delivered = %q", p)
	}
}

func TestTerminalWebhookAgeAndShape(t *testing.T) {
	term := NewTerminal("sk_test_key", "", "", nil)
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	old := `{"event_id":"EV-1","event":"pickup.completed","occurred_at":"2026-12-05T11:00:00Z","data":{"pickup_id":"PK-1","shipment_ids":["SH-9"]}}`
	if _, err := term.ParseWebhook([]byte(old), signed("sk_test_key", old), now); !errors.Is(err, ErrStaleWebhook) {
		t.Errorf("15-day-old event: err = %v, want ErrStaleWebhook", err)
	}
	future := `{"event_id":"EV-2","event":"pickup.completed","occurred_at":"2027-01-05T11:00:00Z","data":{"pickup_id":"PK-1","shipment_ids":["SH-9"]}}`
	ev, err := term.ParseWebhook([]byte(future), signed("sk_test_key", future), now)
	if err != nil || !ev.OccurredAt.Equal(now) {
		t.Errorf("future event: %v at %v, want clamped to now", err, ev.OccurredAt)
	}
	for _, body := range []string{
		`not json`,
		`{"event_id":"EV-3","event":"pickup.completed","occurred_at":"2026-12-20T11:00:00Z","data":{"shipment_ids":[]}}`,
		`{"event_id":"EV-4","event":"pickup.completed","occurred_at":"2026-12-20T11:00:00Z","data":{"shipment_ids":["../x"]}}`,
	} {
		if _, err := term.ParseWebhook([]byte(body), signed("sk_test_key", body), now); !errors.Is(err, ErrBadWebhook) {
			t.Errorf("%s: err = %v, want ErrBadWebhook", body, err)
		}
	}
}

func TestNewProvider(t *testing.T) {
	for _, off := range []string{"", "off", "none"} {
		p, err := New(Config{Provider: off}, nil)
		if p != nil || err != nil {
			t.Errorf("%q: %v, %v; want off", off, p, err)
		}
	}
	if _, err := New(Config{Provider: "terminal"}, nil); err == nil {
		t.Error("terminal without a key accepted")
	}
	if _, err := New(Config{Provider: "shipbubble", APIKey: "k"}, nil); err == nil {
		t.Error("unknown provider accepted")
	}
	p, err := New(Config{Provider: "terminal", APIKey: "k"}, nil)
	if err != nil || p.Name() != "terminal" {
		t.Fatalf("terminal: %v, %v", p, err)
	}
	if p.(*Terminal).baseURL != TerminalSandboxURL {
		t.Errorf("default base URL = %s, want the sandbox", p.(*Terminal).baseURL)
	}
}

func TestTerminalFailuresNameTheStep(t *testing.T) {
	// Packaging fails: the quote call is never made.
	f, term := newFakeTerminal(t)
	f.handlers["GET /packaging/default/terminal"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"status":false,"message":"Wallet\nnot active"}`)
	}
	_, err := term.Quote(context.Background(), testQuoteRequest())
	got := Describe(err)
	if want := `step=packaging status=403 message="Walletnot active"`; got != want {
		t.Errorf("packaging: Describe = %s, want %s", got, want)
	}
	if n := f.count("POST /rates/shipment/quotes"); n != 0 {
		t.Errorf("quote call made %d times after packaging failed", n)
	}

	// Packaging works, the quote call fails.
	f, term = newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.handlers["POST /rates/shipment/quotes"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"status":false,"message":"Pickup address is invalid"}`)
	}
	_, err = term.Quote(context.Background(), testQuoteRequest())
	got = Describe(err)
	if want := `step=quotes status=422 message="Pickup address is invalid"`; got != want {
		t.Errorf("quotes: Describe = %s, want %s", got, want)
	}
	if strings.Contains(got, "sk_test_key") {
		t.Error("the log line carries the API key")
	}

	// No default packaging in the answer: a constant reason, still named.
	f, term = newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{}}`)
	_, err = term.Quote(context.Background(), testQuoteRequest())
	if got, want := Describe(err), `step=packaging reason="Terminal has no default packaging"`; got != want {
		t.Errorf("no packaging: Describe = %s, want %s", got, want)
	}

	// The sentinels still match through the step wrapper.
	f, term = newFakeTerminal(t)
	f.on("GET /packaging/default/terminal", `{"status":true,"data":{"packaging_id":"PA-1"}}`)
	f.on("POST /rates/shipment/quotes", `{"status":true,"data":[]}`)
	if _, err = term.Quote(context.Background(), testQuoteRequest()); !errors.Is(err, ErrNoRates) {
		t.Errorf("no rates: err = %v, want ErrNoRates", err)
	}
	f.handlers["POST /shipments/pickup"] = func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusBadGateway) }
	_, err = term.Book(context.Background(), "SH-1", "RT-1")
	if !errors.Is(err, ErrUncertain) {
		t.Errorf("book on 502: err = %v, want ErrUncertain", err)
	}
	if got, want := Describe(err), `step=book reason="the courier provider didn't answer; the request may or may not have gone through (Terminal answered 502)"`; got != want {
		t.Errorf("book: Describe = %s, want %s", got, want)
	}
}
