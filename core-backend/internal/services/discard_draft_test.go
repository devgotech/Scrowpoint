package services

import (
	"context"
	"testing"

	"core-backend/internal/db"
)

// A seller who started a listing and changed their mind can throw the draft
// away; the next visit to the sell page starts an empty one.
func TestDiscardDraft(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{
		Email: "seller-discard@example.com", Password: "test-pass-123", Name: "Seller",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	service := NewListingService(auth)

	draft, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Brand: "Apple", Model: "iPhone 12", Price: -1})
	if err != nil {
		t.Fatalf("UpdateDraft returned error: %v", err)
	}

	if err := service.DiscardDraft(ctx, seller.ID); err != nil {
		t.Fatalf("DiscardDraft returned error: %v", err)
	}
	if draft.Status != db.ListingRemoved || draft.DeletedAt == nil {
		t.Errorf("discarded draft status = %s, deletedAt = %v; want removed and set", draft.Status, draft.DeletedAt)
	}

	fresh, err := service.GetOrCreateDraft(ctx, seller.ID)
	if err != nil {
		t.Fatalf("GetOrCreateDraft returned error: %v", err)
	}
	if fresh.ID == draft.ID || fresh.Brand != "" || fresh.Model != "" {
		t.Errorf("after discarding, the sell page got the old draft back: %+v", fresh)
	}

	// Discarding with no draft is fine (a double tap, or two tabs).
	if err := service.DiscardDraft(ctx, seller.ID); err != nil {
		t.Errorf("second DiscardDraft returned error: %v", err)
	}
}
