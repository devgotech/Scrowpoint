package notify

import (
	"strings"
	"testing"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func sellerCancelledEvent(strikes int, paused bool) services.Event {
	o := testOrder(db.EscrowStateRefunded)
	o.CancelReason = db.CancelReasonSeller
	o.SellerCancelReason = db.SellerCancelSoldElsewhere
	o.BuyerRefundAmount = o.TotalAmount
	o.RefundIncludesFee = true
	return services.Event{Kind: services.EventOrderSellerCancelled, Order: o, Reason: db.SellerCancelSoldElsewhere,
		Strikes: strikes, ListingsPaused: paused, SellerName: "Bakare Gadgets"}
}

func TestSellerCancelEmailsBothSides(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, services.NewEmailLog(), lookup, "https://www.scrowpoint.test")
	n.Handle(sellerCancelledEvent(1, false))
	n.Wait()
	got := mailer.byRecipient()
	if strings.Join(got["ada@example.com"], ",") != "order_seller_cancelled" || strings.Join(got["tunde@example.com"], ",") != "order_cancel_confirmed" || len(got) != 2 {
		t.Fatalf("sent %v", got)
	}
	for _, msg := range mailer.sent {
		switch msg.To {
		case "ada@example.com":
			for _, want := range []string{"Bakare Gadgets cancelled your order", "it was sold elsewhere", "₦697,275", "including our fee", "5 to 10 working days"} {
				if !strings.Contains(msg.Subject+msg.Body, want) {
					t.Errorf("buyer email lacks %q:\n%s\n%s", want, msg.Subject, msg.Body)
				}
			}
		case "tunde@example.com":
			for _, want := range []string{"strike 1 of 3 in 90 days", "3 strikes in 90 days pauses your listings", "Sold elsewhere"} {
				if !strings.Contains(msg.Body, want) {
					t.Errorf("seller email lacks %q:\n%s", want, msg.Body)
				}
			}
		}
	}
}

func TestThirdStrikeEmailSaysListingsArePaused(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(sellerCancelledEvent(3, true))
	n.Wait()
	for _, msg := range mailer.sent {
		if msg.To == "tunde@example.com" && (!strings.Contains(msg.Subject, "paused") || !strings.Contains(msg.Body, "strike 3 of 3")) {
			t.Fatalf("seller email = %q\n%s", msg.Subject, msg.Body)
		}
	}
}

func TestSellerCancelReachesBothBells(t *testing.T) {
	for _, paused := range []bool{false, true} {
		inApp := &chatInApp{}
		n := New(&fakeMailer{}, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
		strikes := 1
		if paused {
			strikes = 3
		}
		n.Handle(sellerCancelledEvent(strikes, paused))
		n.Wait()
		if len(inApp.notices) != 2 {
			t.Fatalf("paused=%v notices = %+v", paused, inApp.notices)
		}
		for _, notice := range inApp.notices {
			switch notice.userID {
			case buyerID:
				if notice.title != "Bakare Gadgets cancelled your order" || !strings.Contains(notice.body, "including our fee") {
					t.Errorf("buyer notice = %+v", notice)
				}
			case sellerID:
				wantTitle := "You cancelled an order"
				if paused {
					wantTitle = "Your listings are paused"
				}
				if notice.title != wantTitle || !strings.Contains(notice.body, "of 3 in 90 days") {
					t.Errorf("seller notice = %+v", notice)
				}
			}
		}
	}
}
