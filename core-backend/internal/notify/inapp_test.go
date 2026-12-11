package notify

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestSellerIsEmailedAndNotifiedWhenADisputeNeedsThem(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	due := time.Date(2026, 12, 9, 15, 0, 0, 0, time.UTC)
	n.Handle(services.Event{Kind: services.EventDisputeOpened, Order: testOrder(db.EscrowStateDisputed),
		UserID: sellerID, Reason: "Doesn't turn on", ExpiresAt: &due})
	n.Wait()

	if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["tunde@example.com"], ",") != "dispute_opened" {
		t.Fatalf("emails = %v, want dispute_opened to the seller", got)
	}
	if body := mailer.sent[0].Body; !strings.Contains(body, "Doesn't turn on") || !strings.Contains(body, "24 hours") {
		t.Fatalf("email body:\n%s", body)
	}
	if len(inApp.notices) != 1 {
		t.Fatalf("in-app notices = %+v", inApp.notices)
	}
	notice := inApp.notices[0]
	if notice.userID != sellerID || notice.title != "The buyer opened a dispute" ||
		!strings.Contains(notice.body, "Doesn't turn on") || notice.link != "/escrow/"+testOrder(db.EscrowStateDisputed).ID.String() {
		t.Fatalf("notice = %+v", notice)
	}
}

func TestBothSidesAreToldWhenTheSellerMissesTheDeadline(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	for _, to := range []uuid.UUID{buyerID, sellerID} {
		n.Handle(services.Event{Kind: services.EventDisputeResponseMissed, Order: testOrder(db.EscrowStateDisputed), UserID: to, Reason: "Never arrived"})
	}
	n.Wait()

	if got := mailer.byRecipient(); len(got) != 2 || got["ada@example.com"][0] != "dispute_sent_to_mediator" || got["tunde@example.com"][0] != "dispute_sent_to_mediator" {
		t.Fatalf("emails = %v, want dispute_sent_to_mediator to each side", got)
	}
	if len(inApp.notices) != 2 {
		t.Fatalf("in-app notices = %+v, want one each", inApp.notices)
	}
	for _, notice := range inApp.notices {
		want := "The seller didn't respond"
		if notice.userID == sellerID {
			want = "You didn't respond"
		}
		if !strings.HasPrefix(notice.body, want) || notice.title != "A mediator is deciding your dispute" {
			t.Fatalf("notice to %s = %+v", notice.userID, notice)
		}
	}
}

func TestTradeUpdatesShowOnTheNotificationsPage(t *testing.T) {
	inspectionEnds := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	cases := []struct {
		kind  services.EventKind
		order func(*db.Order)
		want  map[uuid.UUID]string // recipient -> title
	}{
		{services.EventOrderFunded, nil, map[uuid.UUID]string{buyerID: "Your payment is held in escrow", sellerID: "Payment held. Time to ship."}},
		{services.EventOrderShipped, func(o *db.Order) { o.TrackingCarrier, o.TrackingNumber = "GIG", "GIG-123" },
			map[uuid.UUID]string{buyerID: "Your gadget is on its way"}},
		{services.EventOrderDelivered, func(o *db.Order) { o.InspectionExpiresAt = &inspectionEnds }, map[uuid.UUID]string{buyerID: "Check your gadget"}},
		{services.EventOrderReleased, nil, map[uuid.UUID]string{sellerID: "Your funds are released", buyerID: "How did the trade go?"}},
		{services.EventOrderRefunded, nil, map[uuid.UUID]string{buyerID: "Your refund is on its way"}},
		{services.EventOrderPlaced, nil, map[uuid.UUID]string{}},
	}
	for _, tc := range cases {
		t.Run(string(tc.kind), func(t *testing.T) {
			order := testOrder(db.EscrowStateInTransit)
			if tc.order != nil {
				tc.order(order)
			}
			inApp := &chatInApp{}
			n := New(&fakeMailer{}, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(services.Event{Kind: tc.kind, Order: order})
			n.Wait()

			got := map[uuid.UUID]string{}
			for _, notice := range inApp.notices {
				got[notice.userID] = notice.title
				if notice.link == "" || strings.Contains(notice.body, "balance") {
					t.Errorf("notice = %+v", notice)
				}
			}
			if len(got) != len(tc.want) {
				t.Fatalf("notices = %+v, want %v", inApp.notices, tc.want)
			}
			for to, title := range tc.want {
				if got[to] != title {
					t.Errorf("notice to %s = %q, want %q", to, got[to], title)
				}
			}
		})
	}
}

func TestAccountSuspensionAndReinstatementReachTheBell(t *testing.T) {
	for kind, title := range map[services.EventKind]string{
		services.EventAccountSuspended:  "Your account is suspended",
		services.EventAccountReinstated: "Your account is back",
	} {
		inApp := &chatInApp{}
		n := New(&fakeMailer{}, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
		n.Handle(services.Event{Kind: kind, UserID: buyerID, Reason: "Chargeback"})
		n.Wait()
		if len(inApp.notices) != 1 || inApp.notices[0].userID != buyerID || inApp.notices[0].title != title {
			t.Errorf("%s: notices = %+v", kind, inApp.notices)
		}
	}
}

func TestReleaseGivesOneBellEntryPerSideAndSaysWhenItWasAutomatic(t *testing.T) {
	for _, automatic := range []bool{false, true} {
		inApp := &chatInApp{}
		n := New(&fakeMailer{}, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
		n.Handle(services.Event{Kind: services.EventOrderReleased, Order: testOrder(db.EscrowStateCompleted), Automatic: automatic})
		n.Wait()
		if len(inApp.notices) != 2 {
			t.Fatalf("automatic=%v notices = %+v, want one for the seller and one for the buyer", automatic, inApp.notices)
		}
		for _, notice := range inApp.notices {
			said := strings.Contains(notice.body, "time to check")
			if said != automatic {
				t.Errorf("automatic=%v: notice %+v", automatic, notice)
			}
			if notice.userID == sellerID && notice.title != "Your funds are released" || notice.userID == buyerID && notice.title != "How did the trade go?" {
				t.Errorf("notice = %+v", notice)
			}
		}
	}
}
