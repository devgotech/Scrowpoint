package services

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type adminUsersFixture struct {
	auth       *AuthService
	listings   *ListingService
	orders     *OrderService
	moderation *ModerationService
	admin      *db.User
	seller     *db.User
	buyer      *db.User
	listing    *db.Listing

	mu     sync.Mutex
	events []Event
}

func newAdminUsersFixture(t *testing.T) *adminUsersFixture {
	t.Helper()
	ctx := context.Background()
	f := &adminUsersFixture{auth: NewAuthService()}
	signUp := func(email, name string, role db.UserRole) *db.User {
		u, err := f.auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: name, Role: role})
		if err != nil {
			t.Fatalf("SignUp %s: %v", email, err)
		}
		return u
	}
	f.admin = signUp("admin-users@example.com", "Kemi Admin", db.RoleAdmin)
	f.seller = signUp("tunde@example.com", "Tunde Bakare", db.RoleSeller)
	f.buyer = signUp("ada@example.com", "Ada Obi", db.RoleBuyer)
	f.auth.Mu.Lock()
	f.seller.KYCStatus = db.KYCApproved
	f.seller.StoreName = "Tunde Gadgets"
	f.seller.Phone = "+2348031234567"
	f.auth.Mu.Unlock()

	f.listings = NewListingService(f.auth)
	f.listing = &db.Listing{
		ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone 13", Category: "smartphone",
		Price: 200000, Currency: "NGN", Status: db.ListingLive,
	}
	f.listings.ListingsByID[f.listing.ID] = f.listing
	f.orders = NewOrderService(f.listings, f.auth)
	escrow := NewEscrowService(f.orders, f.auth)
	disputes := NewDisputeService(f.orders, escrow, f.auth)
	f.moderation = NewModerationService(f.auth, disputes, f.orders, NewKYCService(f.auth, NewSmileIDClient("", "")))
	f.moderation.SetListings(f.listings)
	events := NewEvents()
	events.Listen(func(ev Event) {
		f.mu.Lock()
		f.events = append(f.events, ev)
		f.mu.Unlock()
	})
	f.moderation.SetEvents(events)
	return f
}

func TestAdminListUsersSearchAndFilters(t *testing.T) {
	ctx := context.Background()
	f := newAdminUsersFixture(t)

	all, total := f.moderation.ListUsers(ctx, AdminUserFilter{})
	if total != 2 || len(all) != 2 {
		t.Fatalf("list = %d of %d, want the 2 customers (staff left out)", len(all), total)
	}
	for _, query := range []string{"tunde gadgets", "TUNDE@example", "8031234567", f.seller.ID.String()} {
		got, n := f.moderation.ListUsers(ctx, AdminUserFilter{Search: query})
		if n != 1 || got[0].ID != f.seller.ID {
			t.Errorf("search %q found %d, want the seller", query, n)
		}
	}
	if _, n := f.moderation.ListUsers(ctx, AdminUserFilter{Search: "kemi"}); n != 0 {
		t.Errorf("search found a staff account")
	}
	if got, n := f.moderation.ListUsers(ctx, AdminUserFilter{Role: "buyer"}); n != 1 || got[0].ID != f.buyer.ID {
		t.Errorf("role filter found %d", n)
	}
	if _, n := f.moderation.ListUsers(ctx, AdminUserFilter{Status: "suspended"}); n != 0 {
		t.Errorf("suspended filter found %d before any suspension", n)
	}
	if page, n := f.moderation.ListUsers(ctx, AdminUserFilter{Page: 2, Limit: 1}); n != 2 || len(page) != 1 {
		t.Errorf("page 2 of 1 = %d rows of %d", len(page), n)
	}
}

func TestAdminSuspendAndReinstate(t *testing.T) {
	ctx := context.Background()
	f := newAdminUsersFixture(t)
	session, err := f.auth.CreateSession(ctx, f.seller.ID, "test", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name   string
		target uuid.UUID
		reason string
		want   error
	}{
		{"short reason", f.seller.ID, "fraud", ErrActionReasonMissing},
		{"self", f.admin.ID, "Testing my own account", ErrAccountSuspendSelf},
		{"staff", func() uuid.UUID {
			m, _ := f.auth.SignUp(ctx, SignUpInput{Email: "med@example.com", Password: "test-pass-123", Name: "Med", Role: db.RoleMediator})
			return m.ID
		}(), "Staff should use the staff panel", ErrAccountIsStaff},
		{"unknown", uuid.New(), "Nobody has this account", ErrAccountNotFound},
	}
	for _, c := range cases {
		if _, err := f.moderation.SuspendUserForAdmin(ctx, c.target, f.admin.ID, c.reason); !errors.Is(err, c.want) {
			t.Errorf("%s: err = %v, want %v", c.name, err, c.want)
		}
	}

	reason := "Three buyers reported fake photos"
	detail, err := f.moderation.SuspendUserForAdmin(ctx, f.seller.ID, f.admin.ID, "  "+reason+" ")
	if err != nil {
		t.Fatalf("suspend: %v", err)
	}
	if !detail.IsSuspended || detail.SuspensionReason != reason || detail.SuspendedAt == nil {
		t.Errorf("detail after suspend: %+v", detail.AdminUserSummary)
	}
	if len(detail.History) != 1 || detail.History[0].AdminName != "Kemi Admin" || detail.History[0].Kind != db.AccountSuspended {
		t.Errorf("history: %+v", detail.History)
	}
	if detail.Activity.LiveListings != 1 {
		t.Errorf("live listings = %d, want 1", detail.Activity.LiveListings)
	}
	if _, err := f.auth.ValidateSession(ctx, f.seller.ID, session.ID); !errors.Is(err, ErrSessionInvalid) {
		t.Errorf("suspended seller still signed in: %v", err)
	}
	if _, err := f.moderation.SuspendUserForAdmin(ctx, f.seller.ID, f.admin.ID, reason); !errors.Is(err, ErrAccountAlready) {
		t.Errorf("second suspend: %v", err)
	}

	// Their listing leaves the marketplace and can't be bought, but stays live.
	if _, n, _ := f.listings.SearchListings(ctx, ListingFilter{}); n != 0 {
		t.Errorf("marketplace still shows %d listings of a suspended seller", n)
	}
	if _, err := f.orders.CreateOrder(ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, FulfillmentMethod: db.FulfillmentShipping, DeliveryAddress: testShipTo()}); !errors.Is(err, ErrSellerSuspended) {
		t.Errorf("order on a suspended seller's listing: %v", err)
	}
	if f.listing.Status != db.ListingLive {
		t.Errorf("listing status changed to %s", f.listing.Status)
	}
	if got, n := f.moderation.ListUsers(ctx, AdminUserFilter{Status: "suspended"}); n != 1 || got[0].SuspensionReason != reason {
		t.Errorf("suspended filter: %d %+v", n, got)
	}

	if _, err := f.moderation.ReinstateUser(ctx, f.buyer.ID, f.admin.ID, "Not suspended at all"); !errors.Is(err, ErrAccountNotSuspended) {
		t.Errorf("reinstating an active account: %v", err)
	}
	detail, err = f.moderation.ReinstateUser(ctx, f.seller.ID, f.admin.ID, "Photos checked, they were real")
	if err != nil {
		t.Fatalf("reinstate: %v", err)
	}
	if detail.IsSuspended || detail.SuspensionReason != "" || len(detail.History) != 2 || detail.History[0].Kind != db.AccountReinstated {
		t.Errorf("after reinstate: %+v history %+v", detail.AdminUserSummary, detail.History)
	}
	if _, n, _ := f.listings.SearchListings(ctx, ListingFilter{}); n != 1 {
		t.Errorf("listing not back on the marketplace: %d", n)
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.events) != 2 || f.events[0].Kind != EventAccountSuspended || f.events[0].Reason != reason ||
		f.events[0].UserID != f.seller.ID || f.events[1].Kind != EventAccountReinstated {
		t.Errorf("events: %+v", f.events)
	}
}

func TestAccountActionsSurviveRestart(t *testing.T) {
	ctx := context.Background()
	svc := newTestPersistentServices()
	user, err := svc.Auth.SignUp(ctx, SignUpInput{Email: "keep@example.com", Password: "test-pass-123", Name: "Keep"})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Moderation.SuspendUser(ctx, user.ID, uuid.New(), "Chargeback fraud reported"); err != nil {
		t.Fatal(err)
	}
	states, err := svc.Export()
	if err != nil {
		t.Fatal(err)
	}
	restored := newTestPersistentServices()
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	detail, err := restored.Moderation.GetUserForAdmin(ctx, user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !detail.IsSuspended || detail.SuspensionReason != "Chargeback fraud reported" || len(detail.History) != 1 {
		t.Errorf("after restart: %+v history %d", detail.AdminUserSummary, len(detail.History))
	}
}

func TestBoughtAndSoldCountOnlyTradesThatWentThrough(t *testing.T) {
	f := newAdminUsersFixture(t)
	add := func(state db.EscrowState) {
		o := &db.Order{ID: uuid.New(), ListingID: f.listing.ID, BuyerID: f.buyer.ID, EscrowState: state}
		f.orders.OrdersByID[o.ID] = o
		f.orders.OrdersByBuyer[f.buyer.ID] = append(f.orders.OrdersByBuyer[f.buyer.ID], o.ID)
		f.orders.OrdersBySeller[f.seller.ID] = append(f.orders.OrdersBySeller[f.seller.ID], o.ID)
	}
	for _, state := range []db.EscrowState{db.EscrowStateCancelled, db.EscrowStateCompleted, db.EscrowStateCreated,
		db.EscrowStateRefunded, db.EscrowStateReleasedManual, db.EscrowStateInTransit} {
		add(state)
	}
	seller := f.moderation.activityOf(f.seller.ID)
	buyer := f.moderation.activityOf(f.buyer.ID)
	if seller.OrdersAsSeller != 2 || buyer.OrdersAsBuyer != 2 || seller.OpenOrders != 1 || buyer.OpenOrders != 1 {
		t.Errorf("seller = %+v, buyer = %+v; want 2 sold, 2 bought, 1 open", seller, buyer)
	}
}
