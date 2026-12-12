package services

import (
	"strings"
	"testing"
)

func TestTradeChatHidesOnlyRealContactDetails(t *testing.T) {
	for _, tc := range []struct {
		in, want string
		hidden   bool
		reason   string
	}{
		{"I used his number as the tracking number, you can call the driver", "I used his number as the tracking number, you can call the driver", false, ""},
		{"Tracking: GIG-08031234567-NG", "Tracking: GIG-08031234567-NG", false, ""},
		{"Waybill 1234080312345678", "Waybill 1234080312345678", false, ""},
		{"Call me on 08031234567", "Call me on [PHONE HIDDEN FOR SAFETY]", true, "a phone number"},
		{"+2348031234567 or 08031234567", "[PHONE HIDDEN FOR SAFETY] or [PHONE HIDDEN FOR SAFETY]", true, "a phone number"},
		{"08031234567 08091234567", "[PHONE HIDDEN FOR SAFETY] [PHONE HIDDEN FOR SAFETY]", true, "a phone number"},
		{"Pay into 0123456789 at GTB", "Pay into [BANK ACCOUNT HIDDEN FOR SAFETY] at GTB", true, "a bank account number"},
		{"Order SP-0123456789-X", "Order SP-0123456789-X", false, ""},
		{"Call 0803 123 4567 or +234 803-123-4567", "Call [PHONE HIDDEN FOR SAFETY] or [PHONE HIDDEN FOR SAFETY]", true, "a phone number"},
		{"WhatsApp 0803.123.4567 now", "WhatsApp [PHONE HIDDEN FOR SAFETY] now", true, "a phone number"},
		{"128 GB, 2 days, 3 scratches", "128 GB, 2 days, 3 scratches", false, ""},
		{"mail ada@example.com", "mail [EMAIL HIDDEN FOR SAFETY]", true, "an email address"},
	} {
		got, hidden, reason := SanitizeTradeChatMessage(tc.in)
		if got != tc.want || hidden != tc.hidden || !strings.Contains(reason, tc.reason) {
			t.Errorf("%q → %q, %v, %q; want %q, %v, mentioning %q", tc.in, got, hidden, reason, tc.want, tc.hidden, tc.reason)
		}
		if tc.hidden && strings.Contains(reason, "bank account") != (tc.reason == "a bank account number") {
			t.Errorf("%q: reason %q names something that wasn't hidden", tc.in, reason)
		}
	}
}

func TestChatMessageIsPassedToTheOtherSide(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	events := NewEvents()
	events.Listen(f.events.listen)
	f.orders.SetEvents(events) // the server wires every service; the fixture only payments
	order := f.paidOrder(100000)
	if _, err := f.orders.AddOrderMessage(f.ctx, order.ID.String(), f.buyer.ID, SendOrderMessageInput{Text: "Ring me on 08031234567"}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.orders.AddOrderMessage(f.ctx, order.ID.String(), f.seller.ID, SendOrderMessageInput{Text: "Shipped today"}); err != nil {
		t.Fatal(err)
	}
	var got []Event
	f.events.mu.Lock()
	for _, ev := range f.events.events {
		if ev.Kind == EventOrderMessage {
			got = append(got, ev)
		}
	}
	f.events.mu.Unlock()
	if len(got) != 2 {
		t.Fatalf("message events = %+v", got)
	}
	if got[0].UserID != f.seller.ID || strings.Contains(got[0].Text, "0803") || got[0].Order == nil || got[0].Order.ID != order.ID {
		t.Fatalf("buyer's message went to %v with %q", got[0].UserID, got[0].Text)
	}
	if got[1].UserID != f.buyer.ID || got[1].Text != "Shipped today" {
		t.Fatalf("seller's message went to %v with %q", got[1].UserID, got[1].Text)
	}
}
