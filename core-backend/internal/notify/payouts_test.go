package notify

import (
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestHeldAndFailedPayoutsTellTheSellerWhatToDo(t *testing.T) {
	orderID := uuid.MustParse("3f2a9c1b-7d4e-4a8b-9c0d-1e2f3a4b5c6d")
	payout := &db.Payout{SellerID: sellerID, Amount: 685000, Currency: "NGN", OrderID: &orderID}
	account := &db.SavedPaymentMethod{UserID: sellerID, BankName: "GTBank", AccountNumberLast4: "4821"}
	cases := []struct {
		kind  services.EventKind
		wants []string
	}{
		{services.EventPayoutHeld, []string{"We can't send your payout yet", "Add a bank account", "₦685,000", "#3F2A9C1B"}},
		{services.EventPayoutFailed, []string{"didn't go through", "GTBank •••• 4821", "₦685,000"}},
	}
	for _, tc := range cases {
		t.Run(string(tc.kind), func(t *testing.T) {
			mailer := &fakeMailer{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
			n.Handle(services.Event{Kind: tc.kind, Payout: payout, Account: account, Reason: "Add a bank account in your own name so we can pay you."})
			n.Wait()
			if len(mailer.sent) != 1 || mailer.sent[0].To != "tunde@example.com" || mailer.sent[0].Template != "payout_failed" {
				t.Fatalf("sent = %+v", mailer.sent)
			}
			for _, want := range tc.wants {
				if !strings.Contains(mailer.sent[0].Body, want) {
					t.Errorf("email lacks %q:\n%s", want, mailer.sent[0].Body)
				}
			}
			if strings.Contains(mailer.sent[0].Body, "Scrowpoint balance") {
				t.Errorf("email still mentions a balance:\n%s", mailer.sent[0].Body)
			}
		})
	}
}

func TestRefundEmailShowsTheAmountAndWhetherTheFeeCameBack(t *testing.T) {
	cases := []struct {
		name  string
		edit  func(o *db.Order)
		wants []string
	}{
		{"item price", func(o *db.Order) { o.BuyerRefundAmount = 685000 },
			[]string{"₦685,000", "The escrow fee and the payment processing fee aren't refunded"}},
		{"with fee", func(o *db.Order) { o.BuyerRefundAmount, o.RefundIncludesFee = 697275, true },
			[]string{"₦697,275", "everything you paid", "The escrow fee and the payment processing fee are included"}},
		{"split", func(o *db.Order) { o.BuyerRefundAmount, o.SellerPayoutAmount = 342500, 342500 },
			[]string{"₦342,500", "ruled a partial refund"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mailer := &fakeMailer{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
			order := testOrder(db.EscrowStateRefunded)
			tc.edit(order)
			n.Handle(services.Event{Kind: services.EventOrderRefunded, Order: order})
			n.Wait()
			if len(mailer.sent) != 1 || mailer.sent[0].Template != "refund_issued" {
				t.Fatalf("sent = %+v", mailer.sent)
			}
			for _, want := range tc.wants {
				if !strings.Contains(mailer.sent[0].Body, want) {
					t.Errorf("email lacks %q:\n%s", want, mailer.sent[0].Body)
				}
			}
		})
	}
}
