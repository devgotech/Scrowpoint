package services

import (
	"context"
	"strings"
	"testing"

	"core-backend/internal/db"
)

func TestResolveListingDetailsPerCategory(t *testing.T) {
	long := strings.Repeat("x", maxSpecTextLen+1)
	tooMany := map[string]string{}
	for i := 0; i < maxSpecKeys+1; i++ {
		tooMany[string(rune('a'+i))] = "1"
	}
	cases := []struct {
		name     string
		category string
		in       DraftListingInput
		wantErr  string // empty: must succeed
	}{
		{"phone ok", "smartphone", DraftListingInput{Origin: "foreign_used", Specs: map[string]string{"ram": "8", "screen": "cracked", "network": "not_sure", "accountLock": "signed_out"}}, ""},
		{"phone ram not sure", "smartphone", DraftListingInput{Specs: map[string]string{"ram": "not_sure"}}, ""},
		{"phone bad enum", "smartphone", DraftListingInput{Specs: map[string]string{"screen": "shiny"}}, `"shiny" isn't a valid answer for screen`},
		{"phone ram text", "smartphone", DraftListingInput{Specs: map[string]string{"ram": "lots"}}, "isn't a valid answer for RAM"},
		{"phone ram decimal", "smartphone", DraftListingInput{Specs: map[string]string{"ram": "8.5"}}, "isn't a valid answer for RAM"},
		{"phone ram out of range", "smartphone", DraftListingInput{Specs: map[string]string{"ram": "999"}}, "isn't a valid answer for RAM"},
		{"phone unknown key", "smartphone", DraftListingInput{Specs: map[string]string{"processor": "M1"}}, "isn't a question for this kind of gadget"},
		{"phone battery only not sure", "smartphone", DraftListingInput{Specs: map[string]string{"batteryHealth": "90"}}, "isn't a valid answer for battery health"},
		{"phone account lock locked is storable", "smartphone", DraftListingInput{Specs: map[string]string{"accountLock": "locked"}}, ""},
		{"phone text too long", "smartphone", DraftListingInput{Specs: map[string]string{"networkLockedTo": long}}, "characters or fewer"},
		{"phone text with markup", "smartphone", DraftListingInput{Specs: map[string]string{"networkLockedTo": "<b>MTN</b>"}}, "isn't a valid answer"},
		{"phone empty value is unanswered", "smartphone", DraftListingInput{Specs: map[string]string{"screen": "  "}}, ""},
		{"laptop ok", "laptop", DraftListingInput{Specs: map[string]string{"processor": "Core i7-1165G7", "ram": "16", "screenSizeInches": "13.3", "batteryCycles": "212", "year": "2021"}}, ""},
		{"laptop decimal ram", "laptop", DraftListingInput{Specs: map[string]string{"ram": "16.5"}}, "isn't a valid answer for RAM"},
		{"laptop screen decimal two places", "laptop", DraftListingInput{Specs: map[string]string{"screenSizeInches": "13.33"}}, "isn't a valid answer"},
		{"laptop ram too small", "laptop", DraftListingInput{Specs: map[string]string{"ram": "1"}}, "isn't a valid answer for RAM"},
		{"laptop phone key", "laptop", DraftListingInput{Specs: map[string]string{"sim": "dual"}}, "isn't a question"},
		{"tablet ok", "tablet", DraftListingInput{Specs: map[string]string{"connectivity": "wifi_only", "pencilIncluded": "yes"}}, ""},
		{"tablet bad", "tablet", DraftListingInput{Specs: map[string]string{"connectivity": "5g"}}, "isn't a valid answer for Wi-Fi or cellular"},
		{"watch ok", "wearable", DraftListingInput{Specs: map[string]string{"sizeMm": "45", "connectivity": "gps", "bandIncluded": "yes"}}, ""},
		{"watch size", "wearable", DraftListingInput{Specs: map[string]string{"sizeMm": "400"}}, "isn't a valid answer for case size"},
		{"console ok", "gaming", DraftListingInput{Specs: map[string]string{"edition": "PS5 disc", "controllers": "2", "onlineBan": "not_sure"}}, ""},
		{"console bad", "gaming", DraftListingInput{Specs: map[string]string{"controllers": "-1"}}, "isn't a valid answer for controllers"},
		{"unknown category takes no specs", "other", DraftListingInput{Specs: map[string]string{"ram": "8"}}, "doesn't take extra details"},
		{"unknown category with no specs", "other", DraftListingInput{Origin: "open_box"}, ""},
		{"too many keys", "smartphone", DraftListingInput{Specs: tooMany}, "isn't a question"}, // unknown keys fail first
		{"bad origin", "smartphone", DraftListingInput{Origin: "stolen"}, `"stolen" isn't a valid answer for where the gadget is from`},
		{"bad fault", "smartphone", DraftListingInput{Faults: []string{"screen_cracked", "haunted"}}, `"haunted" isn't a valid answer for faults`},
		{"none with others", "smartphone", DraftListingInput{Faults: []string{"none", "body_dents"}}, `"none" can't be combined`},
		{"none alone", "smartphone", DraftListingInput{Faults: []string{"none"}, Repairs: []string{"none"}}, ""},
		{"bad repair", "smartphone", DraftListingInput{Repairs: []string{"paint"}}, "isn't a valid answer for repairs"},
		{"bad box", "smartphone", DraftListingInput{InTheBox: []string{"box", "free gift"}}, "isn't a valid answer for what's in the box"},
		{"too many list items", "smartphone", DraftListingInput{Faults: manyFaults()}, "too many choices"},
		{"bad warranty", "smartphone", DraftListingInput{WarrantyUntil: strPtr("2027-13")}, "when the warranty ends"},
		{"warranty ok", "smartphone", DraftListingInput{WarrantyUntil: strPtr("2027-03")}, ""},
		{"warranty clear", "smartphone", DraftListingInput{WarrantyUntil: strPtr("")}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := resolveListingDetails(c.category, c.in)
			if c.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Fatalf("error = %v, want it to contain %q", err, c.wantErr)
			}
		})
	}
}

func manyFaults() []string {
	// Every option but "none" is more than the cap allows.
	return append([]string{}, ListingFaultOptions[1:]...)
}

func strPtr(s string) *string { return &s }

func TestCleanChoiceListDedupes(t *testing.T) {
	got, err := cleanChoiceList("faults", []string{" body_dents", "body_dents", "", "overheating"}, ListingFaultOptions)
	if err != nil || len(got) != 2 || got[0] != "body_dents" || got[1] != "overheating" {
		t.Fatalf("got %v, %v", got, err)
	}
}

func TestSpecTablesAreConsistent(t *testing.T) {
	for cat, defs := range listingSpecTables {
		seen := map[string]bool{}
		for _, d := range defs {
			if seen[d.Key] {
				t.Errorf("%s: duplicate key %s", cat, d.Key)
			}
			seen[d.Key] = true
			if d.Label == "" {
				t.Errorf("%s.%s has no label", cat, d.Key)
			}
			if d.Kind == specEnum && len(d.Values) == 0 {
				t.Errorf("%s.%s has no values", cat, d.Key)
			}
		}
		if len(defs) > maxSpecKeys {
			t.Errorf("%s has more keys than the cap", cat)
		}
	}
}

func TestApplyDropsSpecsFromOtherCategories(t *testing.T) {
	l := db.Listing{Category: "smartphone", Specs: map[string]string{"ram": "8", "sim": "dual", "screen": "no_marks"}}
	original := l.Specs
	details, err := resolveListingDetails("tablet", DraftListingInput{})
	if err != nil {
		t.Fatal(err)
	}
	details.apply(&l, "tablet")
	// ram and screen exist for tablets; sim does not.
	if len(l.Specs) != 2 || l.Specs["sim"] != "" || l.Specs["ram"] != "8" {
		t.Errorf("specs after category change = %v", l.Specs)
	}
	if len(original) != 3 {
		t.Error("apply edited the shared map instead of replacing it")
	}
	details, _ = resolveListingDetails("laptop", DraftListingInput{})
	details.apply(&l, "laptop")
	if l.Specs["screen"] != "" || l.Specs["ram"] != "8" {
		t.Errorf("laptop kept a tablet-only key: %v", l.Specs)
	}
	details, _ = resolveListingDetails("gaming", DraftListingInput{})
	details.apply(&l, "gaming")
	if l.Specs != nil {
		t.Errorf("console kept %v", l.Specs)
	}
}

func TestMissingListingDetails(t *testing.T) {
	has := func(missing []string, label string) bool {
		for _, m := range missing {
			if m == label {
				return true
			}
		}
		return false
	}
	empty := db.Listing{Category: "smartphone", Brand: "Apple"}
	missing := missingListingDetails(empty)
	for _, want := range []string{"where the gadget is from", "screen", "iPhone parts message", "battery health", "iCloud or Google account lock"} {
		if !has(missing, want) {
			t.Errorf("empty iPhone: %q not reported in %v", want, missing)
		}
	}
	if has(missing, "RAM") {
		t.Error("RAM is asked of Android phones only")
	}
	if !has(missingListingDetails(db.Listing{Category: "smartphone", Brand: "Tecno"}), "RAM") {
		t.Error("Android phone should need RAM")
	}

	complete := db.Listing{
		Category: "smartphone", Brand: "Apple", Origin: "foreign_used", BatteryHealth: 88,
		Faults: []string{"none"}, Repairs: []string{"none"},
		Specs: map[string]string{"screen": "no_marks", "biometrics": "works", "accountLock": "signed_out", "network": "not_sure", "partsMessage": "none"},
	}
	if m := missingListingDetails(complete); len(m) != 0 {
		t.Errorf("complete iPhone still missing %v", m)
	}
	complete.BatteryHealth = 0
	if m := missingListingDetails(complete); len(m) != 1 || m[0] != "battery health" {
		t.Errorf("no battery figure should be missing, got %v", m)
	}
	complete.Specs["batteryHealth"] = ListingNotSure
	if m := missingListingDetails(complete); len(m) != 0 {
		t.Errorf("not_sure should count as an answer, missing %v", m)
	}

	// A category with no table needs only the shared details.
	other := db.Listing{Category: "other", Origin: "open_box", Faults: []string{"none"}, Repairs: []string{"none"}}
	if m := missingListingDetails(other); len(m) != 0 {
		t.Errorf("unknown category missing %v", m)
	}
}

// withDetails adds a complete set of answers for an Apple phone, so a test
// that is about something else can still publish.
func withDetails(in DraftListingInput) DraftListingInput {
	in.Origin = "nigerian_used"
	in.Faults = []string{"none"}
	in.Repairs = []string{"none"}
	in.Specs = map[string]string{
		"screen": "no_marks", "biometrics": "works", "accountLock": "signed_out",
		"network": "unlocked", "partsMessage": "none", "batteryHealth": ListingNotSure,
	}
	return in
}

func TestPublishChecksAccountLockAndRequiredDetails(t *testing.T) {
	err := checkListingDetailsForPublish(db.Listing{Category: "smartphone", Brand: "Apple"})
	if err == nil || !strings.Contains(err.Error(), "answer these before publishing") ||
		!strings.Contains(err.Error(), "where the gadget is from") || !strings.Contains(err.Error(), "faults") {
		t.Errorf("a listing with no details was not refused in plain words: %v", err)
	}
	err = checkListingDetailsForPublish(db.Listing{Category: "smartphone", Specs: map[string]string{"accountLock": "locked"}})
	if err == nil || !strings.Contains(err.Error(), "before publishing") {
		t.Errorf("a locked account was not refused: %v", err)
	}
}

func TestPublishNeedsDetailsButEditingDoesNot(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "details-seller@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatal(err)
	}
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL
	base := DraftListingInput{
		Category: "smartphone", Brand: "Apple", Model: "iPhone 12", Condition: db.ConditionGood, Price: 300000,
		Storage: "128GB", IMEI: "490154203237518", LocationCity: "Ikeja", LocationState: "Lagos",
		DeliveryFeeMode: db.DeliveryFeeOnCollection,
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, base); err != nil {
		t.Fatal(err)
	}
	if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testPhotoURL(seller.ID), MediaType: "photo"}); err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()

	// A locked account is stored on the draft but blocks publishing.
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Specs: map[string]string{"accountLock": "locked"}}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "before publishing") {
		t.Fatalf("publish with a locked account = %v", err)
	}
	// A bad answer changes nothing.
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Category: "laptop", Origin: "bogus"}); err == nil {
		t.Fatal("bad origin was accepted")
	}
	draft, _ := service.GetOrCreateDraft(ctx, seller.ID)
	if draft.Category != "smartphone" || draft.Specs["accountLock"] != "locked" {
		t.Fatalf("a refused update changed the draft: %+v", draft)
	}
	// Changing category drops the keys that don't belong, without an error.
	draft, err = service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Category: "gaming"})
	if err != nil || draft.Category != "gaming" || draft.Specs["accountLock"] != "locked" {
		// accountLock exists for consoles too, so it stays.
		t.Fatalf("category change: %v %+v", err, draft.Specs)
	}
	draft, err = service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Category: "smartphone", Specs: map[string]string{"screen": "cracked", "accountLock": "signed_out"}})
	if err != nil {
		t.Fatal(err)
	}
	draft, err = service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Category: "laptop"})
	if err != nil || draft.Specs["screen"] != "" || draft.Specs["accountLock"] != "signed_out" {
		t.Fatalf("laptop kept phone-only keys: %v %v", err, draft.Specs)
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, DraftListingInput{Price: 300000, Category: "smartphone", Specs: map[string]string{}}); err != nil {
		t.Fatal(err)
	}

	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "answer these before publishing") {
		t.Fatalf("publish with no details = %v, want the list of what is missing", err)
	}
	if _, err := service.UpdateDraft(ctx, seller.ID, withDetails(DraftListingInput{Price: 300000, Category: "smartphone"})); err != nil {
		t.Fatal(err)
	}
	live, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatalf("publish with details: %v", err)
	}

	// Editing never demands the details: a listing that lacks them (published
	// before E6) can still be changed. Details sent are validated.
	if _, err := service.UpdateListing(ctx, seller.ID, live.ID, DraftListingInput{
		Specs: map[string]string{}, Faults: []string{}, Repairs: []string{},
	}); err != nil {
		t.Fatalf("clearing details on edit: %v", err)
	}
	if _, err := service.UpdateListing(ctx, seller.ID, live.ID, DraftListingInput{Price: 310000}); err != nil {
		t.Fatalf("plain edit of an old listing: %v", err)
	}
	if _, err := service.UpdateListing(ctx, seller.ID, live.ID, DraftListingInput{Price: 300000, Specs: map[string]string{"screen": "shiny"}}); err == nil {
		t.Fatal("edit accepted a bad spec")
	}
	if _, err := service.UpdateListing(ctx, seller.ID, live.ID, DraftListingInput{Faults: []string{"none", "overheating"}}); err == nil {
		t.Fatal("edit accepted none combined with another fault")
	}
	edited, err := service.UpdateListing(ctx, seller.ID, live.ID, DraftListingInput{
		Origin: "nigerian_used", Faults: []string{"body_dents"}, Repairs: []string{"none"}, InTheBox: []string{"box", "charger"},
		Specs: map[string]string{"screen": "light_scratches", "ram": "not_sure"},
	})
	if err != nil {
		t.Fatalf("edit with details: %v", err)
	}
	if edited.Origin != "nigerian_used" || edited.Specs["screen"] != "light_scratches" || len(edited.InTheBox) != 2 {
		t.Errorf("details not saved: %+v", edited)
	}
	public, err := service.GetListingByID(ctx, live.ID)
	if err != nil || public.Origin != "nigerian_used" || public.Specs["ram"] != "not_sure" || public.IMEI != "" {
		t.Errorf("public listing: %+v %v", public, err)
	}
}
