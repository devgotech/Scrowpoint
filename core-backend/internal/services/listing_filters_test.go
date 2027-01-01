package services

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestLocationAndDeclaredFilters(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "filters@example.com", Password: "test-pass-123", Name: "Filter Seller"})
	if err != nil {
		t.Fatal(err)
	}
	s := NewListingService(auth)
	thisMonth := time.Now().In(lagos).Format("2006-01")
	add := func(l db.Listing) {
		l.ID, l.SellerID, l.Status, l.CreatedAt = uuid.New(), seller.ID, db.ListingLive, time.Now()
		s.ListingsByID[l.ID] = &l
	}
	add(db.Listing{Model: "best", LocationState: "Lagos State", Faults: []string{"none"}, Repairs: []string{"none"}, BatteryHealth: 85,
		WarrantyUntil: thisMonth, DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping, db.FulfillmentLocalHandoff}})
	add(db.Listing{Model: "worn", LocationState: "Abuja", Faults: []string{"screen_cracked"}, Repairs: []string{"battery"}, BatteryHealth: 84,
		WarrantyUntil: "2020-01", DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping}})
	add(db.Listing{Model: "old"}) // from before these questions were asked

	for name, c := range map[string]struct {
		filter ListingFilter
		want   string
	}{
		"Lagos":          {ListingFilter{State: "lagos"}, "best"},
		"FCT":            {ListingFilter{State: "FCT"}, "worn"},
		"no faults":      {ListingFilter{NoFaults: true}, "best"},
		"never repaired": {ListingFilter{NoRepairs: true}, "best"},
		"battery":        {ListingFilter{MinBattery: 85}, "best"},
		"warranty":       {ListingFilter{Warranty: true}, "best"},
		"meet":           {ListingFilter{MeetInPerson: true}, "best"},
		"no such state":  {ListingFilter{State: "Kano"}, ""},
	} {
		items, total, err := s.SearchListings(ctx, c.filter)
		if err != nil {
			t.Fatal(err)
		}
		if c.want == "" && total != 0 || c.want != "" && (total != 1 || items[0].Model != c.want) {
			t.Errorf("%s: %d results %v, want %q", name, total, items, c.want)
		}
	}
	if _, total, _ := s.SearchListings(ctx, ListingFilter{}); total != 3 {
		t.Errorf("no filter: %d results, want 3", total)
	}
}

func TestChatClockIsLagosTime(t *testing.T) {
	at := time.Date(2026, 12, 12, 16, 49, 0, 0, time.UTC)
	if got := chatClock(at); got != "5:49 PM WAT" {
		t.Errorf("chatClock = %q", got)
	}
}
