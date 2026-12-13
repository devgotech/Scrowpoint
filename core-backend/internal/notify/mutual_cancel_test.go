package notify

import (
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func mutualEvent(kind services.EventKind, to interface{}, reason string) services.Event {
	o := testOrder(db.EscrowStateFundsHeld)
	ev := services.Event{Kind: kind, Order: o, Reason: reason, SenderName: "Bakare Gadgets", SellerName: "Bakare Gadgets"}
	switch to {
	case "buyer":
		ev.UserID = buyerID
	case "seller":
		ev.UserID = sellerID
	}
	return ev
}

func TestMutualCancelRequestEmailsAndBellGoToTheOtherSide(t *testing.T) {
	exp := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	ev := mutualEvent(services.EventCancelRequested, "buyer", "seller")
	ev.Text = "I can't ship this week"
	ev.ExpiresAt = &exp
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	n.Handle(ev)
	n.Wait()
	if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["ada@example.com"], ",") != "order_cancel_requested" {
		t.Fatalf("sent %v", got)
	}
	body := mailer.sent[0].Subject + mailer.sent[0].Body
	for _, want := range []string{"Bakare Gadgets asked to cancel", "I can't ship this week", "including our fee"} {
		if !strings.Contains(body, want) {
			t.Errorf("email lacks %q:\n%s", want, body)
		}
	}
	if len(inApp.notices) != 1 || inApp.notices[0].userID != buyerID || inApp.notices[0].title != "A request to cancel your order" {
		t.Fatalf("notices = %+v", inApp.notices)
	}

	// To the seller: no strike for them.
	ev = mutualEvent(services.EventCancelRequested, "seller", "buyer")
	mailer = &fakeMailer{}
	n = New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(ev)
	n.Wait()
	if len(mailer.sent) != 1 || mailer.sent[0].To != "tunde@example.com" || !strings.Contains(mailer.sent[0].Body, "no strike") {
		t.Fatalf("seller email = %+v", mailer.sent)
	}
}

func TestMutualCancelAnswersGoToTheRightPerson(t *testing.T) {
	for _, c := range []struct {
		reason, to, name, title string
	}{
		{"declined", "buyer", "ada@example.com", "Your cancel request was declined"},
		{"expired", "buyer", "ada@example.com", "Your cancel request lapsed"},
		{"withdrawn", "seller", "tunde@example.com", "A cancel request was withdrawn"},
	} {
		mailer, inApp := &fakeMailer{}, &chatInApp{}
		n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
		n.Handle(mutualEvent(services.EventCancelRequestAnswered, c.to, c.reason))
		n.Wait()
		got := mailer.byRecipient()
		if len(got) != 1 || strings.Join(got[c.name], ",") != "order_cancel_request_answered" {
			t.Fatalf("%s: sent %v", c.reason, got)
		}
		if len(inApp.notices) != 1 || inApp.notices[0].title != c.title {
			t.Fatalf("%s: notices = %+v", c.reason, inApp.notices)
		}
	}
}

func TestMutualCancelDoneTellsBothSides(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	for _, to := range []string{"buyer", "seller"} {
		ev := mutualEvent(services.EventOrderMutualCancelled, to, "buyer")
		ev.Order.CancelReason = db.CancelReasonMutual
		ev.Order.BuyerRefundAmount = ev.Order.TotalAmount
		ev.ListingBackOnSale = true
		n.Handle(ev)
	}
	n.Wait()
	got := mailer.byRecipient()
	if len(got) != 2 || strings.Join(got["ada@example.com"], ",") != "order_mutual_cancelled" || strings.Join(got["tunde@example.com"], ",") != "order_mutual_cancelled" {
		t.Fatalf("sent %v", got)
	}
	for _, msg := range mailer.sent {
		text := msg.Subject + msg.Body
		if msg.To == "ada@example.com" && (!strings.Contains(text, "₦697,275") || !strings.Contains(text, "including our fee")) {
			t.Errorf("buyer email:\n%s", text)
		}
		if msg.To == "tunde@example.com" && (!strings.Contains(text, "no strike") || !strings.Contains(text, "back on sale")) {
			t.Errorf("seller email:\n%s", text)
		}
	}
	if len(inApp.notices) != 2 {
		t.Fatalf("notices = %+v", inApp.notices)
	}
}

func TestStrikeRemovedEmailAndBell(t *testing.T) {
	for _, unpaused := range []bool{false, true} {
		mailer, inApp := &fakeMailer{}, &chatInApp{}
		n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
		n.Handle(services.Event{Kind: services.EventSellerStrikeRemoved, UserID: sellerID, Strikes: 2, Unpaused: unpaused})
		n.Wait()
		if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["tunde@example.com"], ",") != "seller_strike_removed" {
			t.Fatalf("sent %v", got)
		}
		text := mailer.sent[0].Subject + mailer.sent[0].Body
		if !strings.Contains(text, "2 of 3 strikes") || strings.Contains(text, "live again") != unpaused {
			t.Errorf("unpaused=%v email:\n%s", unpaused, text)
		}
		wantTitle := "A strike was removed"
		if unpaused {
			wantTitle = "Your listings are live again"
		}
		if len(inApp.notices) != 1 || inApp.notices[0].userID != sellerID || inApp.notices[0].title != wantTitle {
			t.Fatalf("unpaused=%v notices = %+v", unpaused, inApp.notices)
		}
	}
}
