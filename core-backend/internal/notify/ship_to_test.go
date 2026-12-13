package notify

import (
	"strings"
	"testing"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestShipNowEmailGivesTheSellerTheAddressButTheNoticeDoesnt(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	addr := &db.CourierAddress{Name: "Chioma Eze", Phone: "08031234567", Street: "12 Allen Avenue", City: "Ikeja", State: "Lagos"}
	n.Handle(services.Event{Kind: services.EventOrderFunded, Order: testOrder(db.EscrowStateFundsHeld), ShipTo: addr})
	n.Wait()

	for _, msg := range mailer.sent {
		hasAddress := strings.Contains(msg.Body, "12 Allen Avenue")
		switch msg.Template {
		case "order_ship_now":
			if !hasAddress || !strings.Contains(msg.Body, "Chioma Eze") || !strings.Contains(msg.Body, "08031234567") || !strings.Contains(msg.Body, "Ikeja, Lagos") {
				t.Fatalf("seller's email lacks the address:\n%s", msg.Body)
			}
		default:
			if hasAddress || strings.Contains(msg.Body, "08031234567") {
				t.Fatalf("%s to %s carries the address", msg.Template, msg.To)
			}
		}
	}
	if len(mailer.sent) != 2 {
		t.Fatalf("emails = %v", mailer.byRecipient())
	}
	for _, notice := range inApp.notices {
		if strings.Contains(notice.body, "Allen Avenue") || strings.Contains(notice.body, "08031234567") {
			t.Fatalf("in-app notice carries the address: %+v", notice)
		}
		if notice.userID == sellerID && !strings.Contains(notice.body, "delivery address is in the escrow room") {
			t.Fatalf("seller's notice = %+v", notice)
		}
	}

	// Without an address (other methods) the email is as before.
	mailer2 := &fakeMailer{}
	n2 := New(mailer2, nil, lookup, "https://www.scrowpoint.test")
	n2.Handle(services.Event{Kind: services.EventOrderFunded, Order: testOrder(db.EscrowStateFundsHeld)})
	n2.Wait()
	for _, msg := range mailer2.sent {
		if strings.Contains(msg.Body, "Send it to") {
			t.Fatalf("%s mentions an address it doesn't have", msg.Template)
		}
	}
}
