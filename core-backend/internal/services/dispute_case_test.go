package services

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestDisputeCaseShowsTheRealTrade(t *testing.T) {
	ctx := context.Background()
	service, order, buyerID := newDisputeServiceFixture(db.EscrowStateInspectionPeriod)
	orders := service.orderService
	auth := service.authService

	listing := orders.listingService.ListingsByID[order.ListingID]
	listing.Brand, listing.Model, listing.Storage = "Apple", "iPhone 13 Pro", "256GB"
	order.ItemPrice, order.DeliveryFee, order.TotalAmount, order.Currency = 400000, 3000, 415090, "NGN"

	adminID := uuid.New()
	auth.UsersByID[buyerID] = &db.User{ID: buyerID, Name: "Ada Obi", Role: db.RoleBuyer}
	auth.UsersByID[listing.SellerID] = &db.User{ID: listing.SellerID, Name: "Tunde Bello", StoreName: "Tunde Phones", Role: db.RoleSeller}
	auth.UsersByID[adminID] = &db.User{ID: adminID, Name: "Staff", Role: db.RoleAdmin}

	if _, err := orders.AddOrderMessage(ctx, order.ID.String(), buyerID, SendOrderMessageInput{Text: "The battery is worse than listed"}); err != nil {
		t.Fatalf("AddOrderMessage: %v", err)
	}
	dispute, err := service.OpenDispute(ctx, buyerID, OpenDisputeInput{OrderID: order.ID, IssueType: "not_as_described", Notes: "Battery is 70%"})
	if err != nil {
		t.Fatalf("OpenDispute: %v", err)
	}

	if dispute.BuyerNotes != "Battery is 70%" {
		t.Errorf("BuyerNotes = %q, want the buyer's words kept apart from the mediator's notes", dispute.BuyerNotes)
	}

	c, err := service.Case(ctx, dispute.ID, adminID, db.RoleAdmin)
	if err != nil {
		t.Fatalf("Case: %v", err)
	}
	if c.Gadget != "Apple iPhone 13 Pro 256GB" {
		t.Errorf("Gadget = %q", c.Gadget)
	}
	if c.BuyerName != "Ada" || c.SellerName != "Tunde Phones" {
		t.Errorf("names = %q / %q, want Ada / Tunde Phones", c.BuyerName, c.SellerName)
	}
	if c.ItemPrice != 400000 || c.DeliveryFee != 3000 || c.Fees != 12090 || c.TotalAmount != 415090 {
		t.Errorf("amounts = %+v", c)
	}
	if c.Status != db.DisputeStatusEvidenceCollection || c.EscrowState != db.EscrowStateDisputed {
		t.Errorf("status = %q, escrow = %q", c.Status, c.EscrowState)
	}
	if len(c.Timeline) != 1 {
		t.Errorf("timeline has %d items, want 1", len(c.Timeline))
	}
	found := false
	for _, m := range c.Chat {
		if m.Text == "The battery is worse than listed" {
			found = true
		}
	}
	if !found {
		t.Errorf("chat does not include the buyer's message: %+v", c.Chat)
	}

	if got := service.EvidenceParty(order.ID, buyerID); got != "buyer" {
		t.Errorf("EvidenceParty(buyer) = %q", got)
	}
	if got := service.EvidenceParty(order.ID, listing.SellerID); got != "seller" {
		t.Errorf("EvidenceParty(seller) = %q", got)
	}
	if got := service.EvidenceParty(order.ID, adminID); got != "" {
		t.Errorf("EvidenceParty(staff) = %q", got)
	}
}
