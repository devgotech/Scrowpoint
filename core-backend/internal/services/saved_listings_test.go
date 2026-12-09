package services

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestSavedListingsOnlyVisibleNewestFirst(t *testing.T) {
	ctx := context.Background()
	service := NewListingService(NewAuthService())
	seller, shopper := uuid.New(), uuid.New()
	add := func(status db.ListingStatus) *db.Listing {
		l := &db.Listing{ID: uuid.New(), SellerID: seller, Status: status, Brand: "Apple", Model: string(status)}
		service.ListingsByID[l.ID] = l
		return l
	}
	older, newer, sold := add(db.ListingLive), add(db.ListingLive), add(db.ListingSold)
	draft, removed := add(db.ListingDraft), add(db.ListingRemoved)

	for _, l := range []*db.Listing{older, newer, sold} {
		if err := service.SaveListing(ctx, shopper, l.ID); err != nil {
			t.Fatalf("SaveListing(%s): %v", l.Status, err)
		}
	}
	for _, l := range []*db.Listing{draft, removed} {
		if err := service.SaveListing(ctx, shopper, l.ID); err == nil {
			t.Errorf("SaveListing accepted a %s listing", l.Status)
		}
	}
	if err := service.SaveListing(ctx, seller, older.ID); err == nil {
		t.Error("a seller saved their own listing")
	}

	// Fix the saved times: older first, then sold, then newer.
	base := time.Now()
	service.SavedListings[shopper][older.ID] = base.Add(-2 * time.Hour)
	service.SavedListings[shopper][sold.ID] = base.Add(-time.Hour)
	service.SavedListings[shopper][newer.ID] = base
	// Saving again keeps the first time.
	if err := service.SaveListing(ctx, shopper, older.ID); err != nil {
		t.Fatal(err)
	}

	// A listing taken down after it was saved drops off the list.
	newer.Status = db.ListingRemoved
	got, err := service.GetSavedListings(ctx, shopper)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != sold.ID || got[1].ID != older.ID {
		t.Fatalf("saved = %v, want sold then older", ids(got))
	}

	if err := service.UnsaveListing(ctx, shopper, sold.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := service.GetSavedListings(ctx, shopper); len(got) != 1 || got[0].ID != older.ID {
		t.Fatalf("after unsave = %v, want older only", ids(got))
	}
}

func ids(listings []db.Listing) []uuid.UUID {
	out := make([]uuid.UUID, len(listings))
	for i, l := range listings {
		out[i] = l.ID
	}
	return out
}
