package services

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// E6 piece 4: filters for where it's from, storage and RAM. Older listings
// have no details and are left out only while the matching filter is set.
func TestSearchListingsDetailFilters(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "filters-seller@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatal(err)
	}
	service := NewListingService(auth)
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	n := 0
	add := func(model, storage, origin string, specs map[string]string) {
		n++
		l := &db.Listing{
			ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive,
			Category: "smartphone", Brand: "Samsung", Model: model, Storage: storage,
			Condition: db.ConditionGood, Price: 100_000, Currency: "NGN",
			Origin: origin, Specs: specs, CreatedAt: base.Add(time.Duration(n) * time.Hour),
		}
		service.Mu.Lock()
		service.ListingsByID[l.ID] = l
		service.Mu.Unlock()
	}
	add("A", "256GB", "new_sealed", map[string]string{"ram": "8"})
	add("B", "128GB", "foreign_used", map[string]string{"ram": "12"})
	add("C", "256gb", "nigerian_used", map[string]string{"ram": "not_sure"})
	add("D", "128GB", "foreign_used", map[string]string{"ram": "4"})
	add("Old", "128GB", "", nil)

	models := func(f ListingFilter) (string, int) {
		items, total, err := service.SearchListings(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		out := ""
		for i := len(items) - 1; i >= 0; i-- { // oldest first
			out += items[i].Model + ","
		}
		return out, total
	}
	check := func(name string, f ListingFilter, want string) {
		t.Helper()
		got, total := models(f)
		if got != want || total != strings.Count(want, ",") {
			t.Errorf("%s = %q (total %d), want %q", name, got, total, want)
		}
	}

	check("no filters", ListingFilter{}, "A,B,C,D,Old,")
	check("origin foreign_used", ListingFilter{Origin: "foreign_used"}, "B,D,")
	check("origin new_sealed", ListingFilter{Origin: "new_sealed"}, "A,")
	check("storage 256GB ignores case", ListingFilter{Storage: "256GB"}, "A,C,")
	check("storage 128gb", ListingFilter{Storage: "128gb"}, "B,D,Old,")
	check("minRam 8", ListingFilter{MinRAM: 8}, "A,B,")
	check("minRam 4 keeps 4", ListingFilter{MinRAM: 4}, "A,B,D,")
	check("minRam 16 none", ListingFilter{MinRAM: 16}, "")
	check("origin + storage", ListingFilter{Origin: "foreign_used", Storage: "128GB"}, "B,D,")
	check("origin + storage + ram", ListingFilter{Origin: "foreign_used", Storage: "128GB", MinRAM: 8}, "B,")
	check("brand + minRam", ListingFilter{Brand: "samsung", MinRAM: 12}, "B,")

	// The total counts the filtered set, not every listing.
	items, total, _ := service.SearchListings(ctx, ListingFilter{MinRAM: 4, Limit: 2})
	if total != 3 || len(items) != 2 {
		t.Errorf("paged minRam total = %d with %d items, want 3 with 2", total, len(items))
	}
}
