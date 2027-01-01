package services

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// A trade's chat holds only what its buyer and seller wrote: no demo
// conversation, and each message says which side of this trade sent it.
func TestOrderChatShowsOnlyRealMessagesWithTheirSide(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	orders := NewOrderService(nil, auth)

	newUser := func(email, name string, role db.UserRole) *db.User {
		u, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: name})
		if err != nil {
			t.Fatal(err)
		}
		u.Role = role
		return u
	}
	// Both are seller accounts: the buyer's side comes from the order.
	buyer := newUser("buyer@example.com", "Ngozi Okafor", db.RoleSeller)
	seller := newUser("seller@example.com", "Tunde Bello", db.RoleSeller)

	orderID := uuid.New()
	orders.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: buyer.ID, EscrowState: db.EscrowStateFundsHeld}
	orders.OrdersBySeller[seller.ID] = []uuid.UUID{orderID}
	key := orderID.String()

	msgs, err := orders.GetOrderMessages(ctx, key, buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 0 {
		t.Fatalf("new trade chat has %d messages, want none", len(msgs))
	}

	if _, err := orders.AddOrderMessage(ctx, key, buyer.ID, SendOrderMessageInput{Text: "When will you ship?", SenderRole: "seller"}); err != nil {
		t.Fatal(err)
	}
	if _, err := orders.AddOrderMessage(ctx, key, seller.ID, SendOrderMessageInput{Text: "Today", SenderRole: "buyer"}); err != nil {
		t.Fatal(err)
	}

	msgs, _ = orders.GetOrderMessages(ctx, key, seller.ID)
	if len(msgs) != 2 {
		t.Fatalf("got %d messages, want 2", len(msgs))
	}
	if msgs[0].SenderRole != "buyer" || msgs[0].SenderName != "Ngozi" || msgs[0].SenderID != buyer.ID.String() {
		t.Errorf("buyer's message = %q %q %q, want buyer Ngozi", msgs[0].SenderRole, msgs[0].SenderName, msgs[0].SenderID)
	}
	if msgs[1].SenderRole != "seller" || msgs[1].SenderName != "Tunde" {
		t.Errorf("seller's message = %q %q, want seller Tunde", msgs[1].SenderRole, msgs[1].SenderName)
	}
}

// Orders created before this change may have the old demo conversation saved;
// it is dropped when the chat is read, and real messages stay.
func TestStoredDemoChatIsDropped(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	orders := NewOrderService(nil, auth)
	buyer, err := auth.SignUp(ctx, SignUpInput{Email: "b@example.com", Password: "test-pass-123", Name: "Ada"})
	if err != nil {
		t.Fatal(err)
	}
	orderID := uuid.New()
	orders.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: buyer.ID}
	key := orderID.String()
	orders.MessagesByOrder[key] = []*db.OrderChatMessage{
		{ID: uuid.New(), SenderRole: "admin", SenderName: "Scrowpoint Concierge", IsMilestone: true, MilestoneTitle: "₦850,000 Safely Locked in Paystack Escrow"},
		{ID: uuid.New(), SenderRole: "seller", SenderName: "Chidi Gadgets (Seller)", Text: "Heading to the GIG Ikeja hub now!"},
		{ID: uuid.New(), SenderRole: "buyer", SenderName: "Adeola (Buyer)", Text: "Awesome, thank you Chidi!"},
		{ID: uuid.New(), SenderID: buyer.ID.String(), SenderRole: "buyer", SenderName: "Ada", Text: "Real question"},
	}

	msgs, err := orders.GetOrderMessages(ctx, key, buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 1 || msgs[0].Text != "Real question" {
		t.Fatalf("got %+v, want only the real message", msgs)
	}
	if len(orders.MessagesByOrder[key]) != 1 {
		t.Errorf("stored chat still has %d messages, want the demo ones removed", len(orders.MessagesByOrder[key]))
	}
}

// The seller sees the buyer's first name, never the buyer's account.
func TestSellerSeesOnlyTheBuyersFirstName(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	buyer, err := auth.SignUp(ctx, SignUpInput{Email: "buyer@example.com", Password: "test-pass-123", Name: "Ngozi Okafor"})
	if err != nil {
		t.Fatal(err)
	}
	orderID := uuid.New()
	order := &db.Order{ID: orderID, BuyerID: buyer.ID, Buyer: buyer}
	orders.OrdersByID[orderID] = order

	got, err := orders.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil {
		t.Fatal(err)
	}
	if got.Buyer != nil {
		t.Errorf("order carries the buyer's account (email %q)", got.Buyer.Email)
	}
	if got.BuyerName != "Ngozi" {
		t.Errorf("BuyerName = %q, want Ngozi", got.BuyerName)
	}
}
