package services

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestOrderChatIsLimitedToTheOrdersParties(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	orders := NewOrderService(nil, auth)

	newUser := func(email string, role db.UserRole) *db.User {
		u, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: email})
		if err != nil {
			t.Fatal(err)
		}
		u.Role = role
		return u
	}
	buyer := newUser("buyer@example.com", db.RoleBuyer)
	seller := newUser("seller@example.com", db.RoleSeller)
	stranger := newUser("stranger@example.com", db.RoleBuyer)
	mediator := newUser("mediator@example.com", db.RoleMediator)

	orderID := uuid.New()
	orders.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: buyer.ID, EscrowState: db.EscrowStateFundsHeld}
	orders.OrdersBySeller[seller.ID] = []uuid.UUID{orderID}
	key := orderID.String()

	for _, who := range []*db.User{buyer, seller, mediator} {
		if _, err := orders.GetOrderMessages(ctx, key, who.ID); err != nil {
			t.Errorf("%s reading chat: %v", who.Email, err)
		}
	}
	if _, err := orders.AddOrderMessage(ctx, key, seller.ID, SendOrderMessageInput{Text: "Shipped today"}); err != nil {
		t.Errorf("seller posting: %v", err)
	}

	if _, err := orders.GetOrderMessages(ctx, key, stranger.ID); err != ErrOrderChatForbidden {
		t.Errorf("stranger reading = %v, want ErrOrderChatForbidden", err)
	}
	if _, err := orders.AddOrderMessage(ctx, key, stranger.ID, SendOrderMessageInput{Text: "hi"}); err != ErrOrderChatForbidden {
		t.Errorf("stranger posting = %v, want ErrOrderChatForbidden", err)
	}
	if _, err := orders.GetOrderMessages(ctx, key, uuid.Nil); err != ErrOrderChatForbidden {
		t.Errorf("anonymous reading a real order = %v, want ErrOrderChatForbidden", err)
	}

	// Demo rooms (not a real order ID) stay open for the sandbox pages.
	if _, err := orders.GetOrderMessages(ctx, "ORD-90210", uuid.Nil); err != nil {
		t.Errorf("demo room: %v", err)
	}
}
