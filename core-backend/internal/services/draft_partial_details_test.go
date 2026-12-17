package services

import (
	"context"
	"reflect"
	"strings"
	"testing"

	"core-backend/internal/db"
)

func newDetailsDraftService(t *testing.T) (*ListingService, *AuthService, *db.User) {
	t.Helper()
	auth := NewAuthService()
	seller, err := auth.SignUp(context.Background(), SignUpInput{Email: "partial-details@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatal(err)
	}
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL
	return service, auth, seller
}

// Half-answered details save on a draft and come back on the next load; only
// publishing needs them complete.
func TestDraftKeepsPartialDetails(t *testing.T) {
	ctx := context.Background()
	service, auth, seller := newDetailsDraftService(t)
	base := DraftListingInput{
		Category: "smartphone", Brand: "Apple", Model: "iPhone 12", Condition: db.ConditionGood, Price: 300000,
		Storage: "128GB", IMEI: "490154203237518", LocationCity: "Ikeja", LocationState: "Lagos",
		DeliveryFeeMode: db.DeliveryFeeOnCollection,
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, base); err != nil {
		t.Fatal(err)
	}

	warranty := "2027-03"
	partial := DraftListingInput{
		Price:         300000,
		Origin:        "foreign_used",
		Faults:        []string{"body_dents"},
		InTheBox:      []string{"box", "charger"},
		WarrantyUntil: &warranty,
		Specs:         map[string]string{"screen": "light_scratches", "accountLock": "locked", "network": "not_sure"},
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, partial); err != nil {
		t.Fatalf("partial details refused on a draft: %v", err)
	}
	// Reload: the draft the next visit sees has every answer.
	got, err := service.GetOrCreateDraft(ctx, seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Origin != "foreign_used" || got.WarrantyUntil != warranty ||
		!reflect.DeepEqual(got.Faults, []string{"body_dents"}) ||
		!reflect.DeepEqual(got.InTheBox, []string{"box", "charger"}) ||
		len(got.Repairs) != 0 ||
		!reflect.DeepEqual(got.Specs, map[string]string{"screen": "light_scratches", "accountLock": "locked", "network": "not_sure"}) {
		t.Fatalf("draft lost answers: %+v", got)
	}

	// A later save that leaves details out changes none of them.
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 310000}); err != nil {
		t.Fatal(err)
	}
	got, _ = service.GetOrCreateDraft(ctx, seller.ID)
	if got.Origin != "foreign_used" || got.Specs["screen"] != "light_scratches" {
		t.Fatalf("a save without details cleared them: %+v", got)
	}

	// Invalid values are still refused on a draft, and change nothing.
	bad := []DraftListingInput{
		{Origin: "stolen"},
		{Specs: map[string]string{"screen": "shiny"}},
		{Specs: map[string]string{"processor": "M1"}},
		{Specs: map[string]string{"networkLockedTo": strings.Repeat("x", maxSpecTextLen+1)}},
		{Faults: []string{"haunted"}},
		{Faults: manyFaults()},
		{WarrantyUntil: strPtr("2027-13")},
	}
	for i, in := range bad {
		in.Price = 310000
		if _, err := service.UpdateDraft(ctx, seller.ID, in); err == nil {
			t.Errorf("bad draft details %d were accepted: %+v", i, in)
		}
	}
	got, _ = service.GetOrCreateDraft(ctx, seller.ID)
	if got.Origin != "foreign_used" || got.Specs["screen"] != "light_scratches" {
		t.Fatalf("a refused save changed the draft: %+v", got)
	}

	// Changing category on the draft drops answers that don't belong.
	got, err = service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 310000, Category: "laptop"})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got.Specs["screen"]; ok {
		t.Errorf("laptop draft kept a phone-only answer: %v", got.Specs)
	}
	if got.Origin != "foreign_used" {
		t.Errorf("shared answers should stay: %+v", got)
	}

	// Publishing needs them complete, and a locked account is refused.
	if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testPhotoURL(seller.ID), MediaType: "photo"}); err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 310000, Category: "smartphone", Specs: map[string]string{"accountLock": "locked"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "before publishing") {
		t.Fatalf("publish with a locked account and half the answers = %v", err)
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 310000, Specs: map[string]string{"accountLock": "signed_out"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "answer these before publishing") {
		t.Fatalf("publish with half the answers = %v, want the missing list", err)
	}
}
