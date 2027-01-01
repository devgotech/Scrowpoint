package services

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func (f *adminUsersFixture) report(t *testing.T, by uuid.UUID, kind db.ReportTargetType, target uuid.UUID) *db.Report {
	t.Helper()
	r, err := f.moderation.CreateReport(context.Background(), by, CreateReportInput{
		TargetType: kind, TargetID: target, Category: db.ReportStolen, Reason: "The IMEI shows as stolen on the network checker",
	})
	if err != nil {
		t.Fatalf("CreateReport: %v", err)
	}
	return r
}

func (f *adminUsersFixture) eventKinds() map[EventKind][]uuid.UUID {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := map[EventKind][]uuid.UUID{}
	for _, ev := range f.events {
		out[ev.Kind] = append(out[ev.Kind], ev.UserID)
	}
	return out
}

func TestCreateReportRules(t *testing.T) {
	ctx := context.Background()
	f := newAdminUsersFixture(t)
	valid := CreateReportInput{TargetType: db.ReportTargetListing, TargetID: f.listing.ID, Category: db.ReportCounterfeit, Reason: "  The box and screen are fake  "}

	r, err := f.moderation.CreateReport(ctx, f.buyer.ID, valid)
	if err != nil {
		t.Fatalf("CreateReport: %v", err)
	}
	if r.Status != db.ReportStatusOpen || r.TargetUserID != f.seller.ID || r.Reason != "The box and screen are fake" || r.Category != db.ReportCounterfeit {
		t.Errorf("report = %+v", r)
	}

	cases := []struct {
		name string
		by   uuid.UUID
		edit func(*CreateReportInput)
		want error
	}{
		{"no category", f.buyer.ID, func(in *CreateReportInput) { in.Category = "" }, ErrReportCategory},
		{"unknown category", f.buyer.ID, func(in *CreateReportInput) { in.Category = "spam" }, ErrReportCategory},
		{"short details", f.buyer.ID, func(in *CreateReportInput) { in.Reason = " fake    " }, ErrReportDetails},
		{"missing listing", f.buyer.ID, func(in *CreateReportInput) { in.TargetID = uuid.New() }, ErrReportTargetMissing},
		{"missing user", f.buyer.ID, func(in *CreateReportInput) { in.TargetType, in.TargetID = db.ReportTargetUser, uuid.New() }, ErrReportTargetMissing},
		{"own listing", f.seller.ID, func(*CreateReportInput) {}, ErrReportSelf},
		{"self", f.buyer.ID, func(in *CreateReportInput) { in.TargetType, in.TargetID = db.ReportTargetUser, f.buyer.ID }, ErrReportSelf},
		{"staff", f.buyer.ID, func(in *CreateReportInput) { in.TargetType, in.TargetID = db.ReportTargetUser, f.admin.ID }, ErrReportStaff},
		{"duplicate while open", f.buyer.ID, func(*CreateReportInput) {}, ErrReportDuplicate},
	}
	for _, c := range cases {
		in := valid
		c.edit(&in)
		if _, err := f.moderation.CreateReport(ctx, c.by, in); !errors.Is(err, c.want) {
			t.Errorf("%s: err = %v, want %v", c.name, err, c.want)
		}
	}
	if _, err := f.moderation.CreateReport(ctx, f.buyer.ID, CreateReportInput{TargetType: "order", TargetID: f.listing.ID, Category: db.ReportOther, Reason: "Something else is wrong"}); err == nil {
		t.Error("accepted an unknown target type")
	}

	// The same person can report the seller's account as well as the listing.
	f.report(t, f.buyer.ID, db.ReportTargetUser, f.seller.ID)

	// Ten reports a day at most.
	for i := 0; i < reportsPerDayLimit-2; i++ {
		l := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Tecno", Model: "Spark", Status: db.ListingLive}
		f.listings.ListingsByID[l.ID] = l
		f.report(t, f.buyer.ID, db.ReportTargetListing, l.ID)
	}
	l := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Status: db.ListingLive}
	f.listings.ListingsByID[l.ID] = l
	if _, err := f.moderation.CreateReport(ctx, f.buyer.ID, CreateReportInput{TargetType: db.ReportTargetListing, TargetID: l.ID, Category: db.ReportOther, Reason: "Another report today"}); !errors.Is(err, ErrReportLimit) {
		t.Errorf("eleventh report: err = %v, want the daily limit", err)
	}
}

func TestReportQueueForAdmin(t *testing.T) {
	ctx := context.Background()
	f := newAdminUsersFixture(t)
	first := f.report(t, f.buyer.ID, db.ReportTargetListing, f.listing.ID)
	second := f.report(t, f.buyer.ID, db.ReportTargetUser, f.seller.ID)
	f.moderation.reportsByID[second.ID].CreatedAt = first.CreatedAt.Add(1)
	about := f.report(t, f.seller.ID, db.ReportTargetUser, f.buyer.ID)
	f.moderation.reportsByID[about.ID].CreatedAt = first.CreatedAt.Add(2)

	open, total, counts := f.moderation.ListReportsForAdmin(ctx, "open", 1, 25)
	if total != 3 || counts.Open != 3 || counts.Reviewed != 0 {
		t.Fatalf("total %d counts %+v", total, counts)
	}
	if open[0].ID != first.ID || open[2].ID != about.ID {
		t.Errorf("open reports aren't oldest first")
	}
	v := open[0]
	if v.ReporterName != "Ada Obi" || v.ReporterEmail != "ada@example.com" || v.TargetName != "Apple iPhone 13" ||
		v.TargetUserName != "Tunde Bakare" || v.ListingStatus != db.ListingLive || v.ListingPrice != 200000 || v.OpenReportsOnUser != 2 {
		t.Errorf("listing report view = %+v", v)
	}
	if open[2].TargetName != "Ada Obi" || open[2].OpenReportsOnUser != 1 {
		t.Errorf("account report view = %+v", open[2])
	}
	if page, total, _ := f.moderation.ListReportsForAdmin(ctx, "", 2, 2); total != 3 || len(page) != 1 {
		t.Errorf("page 2 of 2 has %d of %d", len(page), total)
	}

	// T5's user page counts listing reports against the seller.
	detail, err := f.moderation.GetUserForAdmin(ctx, f.seller.ID)
	if err != nil || detail.Activity.OpenReports != 2 {
		t.Errorf("seller open reports = %d (%v), want 2", detail.Activity.OpenReports, err)
	}
}

func TestResolveReportActions(t *testing.T) {
	ctx := context.Background()
	f := newAdminUsersFixture(t)
	other, err := f.auth.SignUp(ctx, SignUpInput{Email: "bola@example.com", Password: "test-pass-123", Name: "Bola"})
	if err != nil {
		t.Fatal(err)
	}
	r1 := f.report(t, f.buyer.ID, db.ReportTargetListing, f.listing.ID)
	r2 := f.report(t, other.ID, db.ReportTargetListing, f.listing.ID)
	r3 := f.report(t, other.ID, db.ReportTargetUser, f.seller.ID)

	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r1.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "short"}); !errors.Is(err, ErrReportNotes) {
		t.Errorf("short notes: %v", err)
	}
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, uuid.New(), ResolveReportInput{Action: ReportActionDismiss, Notes: "Nothing wrong here"}); !errors.Is(err, ErrReportNotFound) {
		t.Errorf("unknown report: %v", err)
	}
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r3.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "Not a listing report"}); !errors.Is(err, ErrReportAction) {
		t.Errorf("take-down on an account report: %v", err)
	}
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r1.ID, ResolveReportInput{Action: "ban", Notes: "Unknown action here"}); !errors.Is(err, ErrReportAction) {
		t.Errorf("unknown action: %v", err)
	}

	// A listing in escrow can't be taken down.
	f.listing.Status = db.ListingLocked
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r1.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "IMEI is on the stolen list"}); !errors.Is(err, ErrListingInEscrow) {
		t.Errorf("locked listing: %v", err)
	}
	f.listing.Status = db.ListingLive

	res, err := f.moderation.ResolveReport(ctx, f.admin.ID, r1.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "IMEI is on the stolen list"})
	if err != nil {
		t.Fatalf("take down: %v", err)
	}
	if res.AlsoResolved != 1 || res.Report.Status != db.ReportStatusReviewed || res.Report.Outcome != db.ReportOutcomeListingRemoved ||
		res.Report.ReviewedBy == nil || *res.Report.ReviewedBy != f.admin.ID || res.Report.ReviewedAt == nil {
		t.Errorf("result = %+v", res.Report)
	}
	if got := f.moderation.reportsByID[r2.ID]; got.Status != db.ReportStatusReviewed || got.Outcome != db.ReportOutcomeListingRemoved {
		t.Errorf("the other report on the listing stayed %s", got.Status)
	}
	if got := f.moderation.reportsByID[r3.ID]; got.Status != db.ReportStatusOpen {
		t.Errorf("the account report closed with the listing")
	}
	if f.listing.Status != db.ListingRemoved || f.listing.TakenDownAt == nil || f.listing.TakeDownReason != "IMEI is on the stolen list" {
		t.Errorf("listing = %s %v %q", f.listing.Status, f.listing.TakenDownAt, f.listing.TakeDownReason)
	}
	if _, err := f.listings.RelistListing(ctx, f.seller.ID, f.listing.ID); !errors.Is(err, ErrListingTakenDown) {
		t.Errorf("seller relisted a taken-down listing: %v", err)
	}
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r2.ID, ResolveReportInput{Action: ReportActionDismiss, Notes: "Nothing wrong here"}); !errors.Is(err, ErrReportClosed) {
		t.Errorf("closed report acted on again: %v", err)
	}

	kinds := f.eventKinds()
	if got := kinds[EventListingTakenDown]; len(got) != 1 || got[0] != f.seller.ID {
		t.Errorf("take-down events to %v", got)
	}
	if got := kinds[EventReportReviewed]; len(got) != 2 {
		t.Errorf("reviewed events to %v, want both reporters", got)
	}
	f.mu.Lock()
	for _, ev := range f.events {
		if ev.Kind == EventListingTakenDown && (ev.Item != "Apple iPhone 13" || ev.Reason != "IMEI is on the stolen list") {
			t.Errorf("take-down event = %+v", ev)
		}
	}
	f.events = nil
	f.mu.Unlock()

	// Suspending closes every open report about the account.
	r4 := f.report(t, f.buyer.ID, db.ReportTargetUser, f.seller.ID)
	res, err = f.moderation.ResolveReport(ctx, f.admin.ID, r4.ID, ResolveReportInput{Action: ReportActionSuspendUser, Notes: "Selling stolen phones twice"})
	if err != nil {
		t.Fatalf("suspend: %v", err)
	}
	if res.AlsoResolved != 1 || res.Report.Outcome != db.ReportOutcomeUserSuspended || !f.seller.IsSuspended {
		t.Errorf("suspend result %+v suspended %v", res, f.seller.IsSuspended)
	}
	if got := f.moderation.reportsByID[r3.ID]; got.Outcome != db.ReportOutcomeUserSuspended {
		t.Errorf("earlier account report outcome = %q", got.Outcome)
	}
	kinds = f.eventKinds()
	if len(kinds[EventAccountSuspended]) != 1 || len(kinds[EventReportReviewed]) != 2 {
		t.Errorf("events after suspension: %v", kinds)
	}

	// Already suspended: the report still closes.
	r5 := f.report(t, other.ID, db.ReportTargetUser, f.seller.ID)
	if _, err := f.moderation.ResolveReport(ctx, f.admin.ID, r5.ID, ResolveReportInput{Action: ReportActionSuspendUser, Notes: "Already suspended for this"}); err != nil {
		t.Errorf("suspending an already suspended account: %v", err)
	}

	// Dismiss and resolve close only the one report.
	r6 := f.report(t, f.seller.ID, db.ReportTargetUser, f.buyer.ID)
	r7 := f.report(t, other.ID, db.ReportTargetUser, f.buyer.ID)
	res, err = f.moderation.ResolveReport(ctx, f.admin.ID, r6.ID, ResolveReportInput{Action: ReportActionDismiss, Notes: "Retaliation, nothing wrong"})
	if err != nil || res.Report.Status != db.ReportStatusDismissed || res.Report.Outcome != db.ReportOutcomeDismissed || res.AlsoResolved != 0 {
		t.Errorf("dismiss: %+v %v", res, err)
	}
	res, err = f.moderation.ResolveReport(ctx, f.admin.ID, r7.ID, ResolveReportInput{Action: ReportActionResolve, Notes: "Spoke to them in support"})
	if err != nil || res.Report.Status != db.ReportStatusReviewed || res.Report.Outcome != db.ReportOutcomeResolved {
		t.Errorf("resolve: %+v %v", res, err)
	}
}

func TestReportsAndTakeDownsSurviveRestart(t *testing.T) {
	ctx := context.Background()
	svc := newTestPersistentServices()
	svc.Moderation.SetListings(svc.Listings)
	seller, _ := svc.Auth.SignUp(ctx, SignUpInput{Email: "s@example.com", Password: "test-pass-123", Name: "Seller"})
	buyer, _ := svc.Auth.SignUp(ctx, SignUpInput{Email: "b@example.com", Password: "test-pass-123", Name: "Buyer"})
	admin, _ := svc.Auth.SignUp(ctx, SignUpInput{Email: "a@example.com", Password: "test-pass-123", Name: "Admin", Role: db.RoleAdmin})
	listing := &db.Listing{ID: uuid.New(), SellerID: seller.ID, Brand: "Samsung", Model: "S22", Status: db.ListingLive}
	svc.Listings.ListingsByID[listing.ID] = listing
	r, err := svc.Moderation.CreateReport(ctx, buyer.ID, CreateReportInput{TargetType: db.ReportTargetListing, TargetID: listing.ID, Category: db.ReportMisleading, Reason: "Photos are of another phone"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Moderation.ResolveReport(ctx, admin.ID, r.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "Photos are from a web search"}); err != nil {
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
	got := restored.Moderation.reportsByID[r.ID]
	if got == nil || got.Outcome != db.ReportOutcomeListingRemoved || got.TargetUserID != seller.ID || got.Category != db.ReportMisleading {
		t.Errorf("restored report = %+v", got)
	}
	if l := restored.Listings.ListingsByID[listing.ID]; l == nil || l.TakenDownAt == nil || l.TakeDownReason != "Photos are from a web search" {
		t.Errorf("restored listing = %+v", l)
	}
}
