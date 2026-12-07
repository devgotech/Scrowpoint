package notify

import (
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestReferralRewardEmailsAndNotifiesTheReferrer(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &fakeInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	expires := time.Date(2027, 6, 7, 12, 0, 0, 0, time.UTC)
	n.Handle(services.Event{Kind: services.EventReferralRewarded, UserID: buyerID, FriendName: "Tunde",
		Amount: services.ReferrerCredit, ExpiresAt: &expires})
	n.Wait()

	if len(mailer.sent) != 1 || mailer.sent[0].To != "ada@example.com" || mailer.sent[0].Template != "referral_reward" {
		t.Fatalf("sent = %+v, want one referral_reward to the referrer", mailer.sent)
	}
	body := mailer.sent[0].Body
	for _, want := range []string{"Tunde finished their first purchase", "₦2,000 off your next escrow fee", "7 Jun 2027", "https://www.scrowpoint.test/settings/profile"} {
		if !strings.Contains(body, want) {
			t.Errorf("email lacks %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "joined Scrowpoint") {
		t.Errorf("email still says the friend only joined:\n%s", body)
	}
	if len(inApp.notices) != 1 || inApp.notices[0].UserID != buyerID || !strings.Contains(inApp.notices[0].Title, "₦2,000") {
		t.Fatalf("in-app notices = %+v, want one about the ₦2,000 credit", inApp.notices)
	}
}

func TestReceiptShowsTheDiscountAndCredit(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	order := testOrder(db.EscrowStateCompleted)
	// ₦10,275 fee: ₦3,000 friend discount, then ₦2,000 credit.
	order.FeeBeforeDiscount, order.FeeDiscount, order.FeeDiscountKind, order.FeeCreditUsed = 10275, 3000, services.DiscountReferral, 2000
	order.PlatformFee = 5275
	order.TotalAmount = 685000 + 5275 + 2000
	n.Handle(services.Event{Kind: services.EventOrderReleased, Order: order})
	n.Wait()

	for _, msg := range mailer.sent {
		if msg.Template != "order_receipt" {
			continue
		}
		for _, want := range []string{"Escrow fee", "₦10,275", "Friend discount", "−₦3,000", "Fee credit", "−₦2,000", "₦692,275"} {
			if !strings.Contains(msg.Body, want) {
				t.Errorf("receipt lacks %q:\n%s", want, msg.Body)
			}
		}
		return
	}
	t.Fatal("no receipt sent")
}
