package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type reviewFixture struct {
	auth     *AuthService
	orders   *OrderService
	listings *ListingService
	buyer    *db.User
	seller   *db.User
	events   []Event
}

func newReviewFixture(t *testing.T) *reviewFixture {
	t.Helper()
	f := &reviewFixture{auth: NewAuthService()}
	f.listings = NewListingService(f.auth)
	f.orders = NewOrderService(f.listings, f.auth)
	events := NewEvents()
	events.Listen(func(ev Event) { f.events = append(f.events, ev) })
	f.orders.SetEvents(events)
	f.buyer = &db.User{ID: uuid.New(), Name: "Ada Obi", Email: "ada@example.com", Role: db.RoleBuyer, CreatedAt: time.Now()}
	f.seller = &db.User{ID: uuid.New(), Name: "Tunde Bello", StoreName: "Tunde Gadgets", Email: "tunde@example.com",
		Role: db.RoleSeller, RatingAvg: 5, CreatedAt: time.Now()}
	f.auth.UsersByID[f.buyer.ID] = f.buyer
	f.auth.UsersByID[f.seller.ID] = f.seller
	return f
}

// order adds an order from the fixture's buyer for a new listing of the
// seller's, ended `ago` in state.
func (f *reviewFixture) order(state db.EscrowState, ago time.Duration) *db.Order {
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone 13"}
	f.listings.ListingsByID[listing.ID] = listing
	ended := time.Now().Add(-ago)
	order := &db.Order{ID: uuid.New(), ListingID: listing.ID, BuyerID: f.buyer.ID, EscrowState: state,
		CompletedAt: &ended, UpdatedAt: ended, Currency: "NGN"}
	f.orders.OrdersByID[order.ID] = order
	f.orders.OrdersBySeller[f.seller.ID] = append(f.orders.OrdersBySeller[f.seller.ID], order.ID)
	f.orders.OrdersByBuyer[f.buyer.ID] = append(f.orders.OrdersByBuyer[f.buyer.ID], order.ID)
	return order
}

func TestBuyerReviewsTheSellerOnceTheTradeEnds(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()
	order := f.order(db.EscrowStateCompleted, time.Hour)

	view, err := f.orders.OrderReview(ctx, order.ID, f.buyer.ID)
	if err != nil || !view.CanReview || view.Review != nil || view.ReviewableUntil == nil {
		t.Fatalf("before reviewing, buyer sees %+v, %v", view, err)
	}

	review, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 4, Comment: "  Phone as described, quick delivery.  "})
	if err != nil {
		t.Fatalf("ReviewOrder: %v", err)
	}
	if review.Rating != 4 || review.Comment != "Phone as described, quick delivery." || review.BuyerName != "Ada" || review.Item != "Apple iPhone 13" {
		t.Errorf("review = %+v", review)
	}
	if f.seller.RatingAvg != 4 || f.seller.RatingCount != 1 {
		t.Errorf("seller rating = %.2f from %d, want 4.00 from 1", f.seller.RatingAvg, f.seller.RatingCount)
	}
	if len(f.events) != 1 || f.events[0].Kind != EventReviewPosted || f.events[0].UserID != f.seller.ID || f.events[0].Amount != 4 {
		t.Errorf("events = %+v, want one review_posted for the seller", f.events)
	}

	if _, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 1}); !errors.Is(err, ErrReviewExists) {
		t.Errorf("second review: err = %v, want ErrReviewExists", err)
	}
	view, _ = f.orders.OrderReview(ctx, order.ID, f.buyer.ID)
	if view.CanReview || view.Review == nil || view.CanReply {
		t.Errorf("after reviewing, buyer sees %+v", view)
	}
	view, _ = f.orders.OrderReview(ctx, order.ID, f.seller.ID)
	if !view.CanReply || view.CanReview {
		t.Errorf("seller sees %+v, want CanReply only", view)
	}
}

func TestReviewRules(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()
	stranger := uuid.New()

	cases := []struct {
		name  string
		order *db.Order
		by    uuid.UUID
		in    ReviewInput
		want  error
	}{
		{"not ended yet", f.order(db.EscrowStateInTransit, 0), f.buyer.ID, ReviewInput{Rating: 5}, ErrReviewNotEnded},
		{"in a dispute", f.order(db.EscrowStateDisputed, 0), f.buyer.ID, ReviewInput{Rating: 5}, ErrReviewNotEnded},
		{"unpaid and cancelled", f.order(db.EscrowStateCancelled, time.Hour), f.buyer.ID, ReviewInput{Rating: 5}, ErrReviewNotEnded},
		{"after 60 days", f.order(db.EscrowStateCompleted, 61*24*time.Hour), f.buyer.ID, ReviewInput{Rating: 5}, ErrReviewWindow},
		{"not the buyer", f.order(db.EscrowStateCompleted, time.Hour), stranger, ReviewInput{Rating: 5}, ErrReviewNotYours},
		{"the seller", f.order(db.EscrowStateCompleted, time.Hour), f.seller.ID, ReviewInput{Rating: 5}, ErrReviewNotYours},
		{"no stars", f.order(db.EscrowStateCompleted, time.Hour), f.buyer.ID, ReviewInput{Rating: 0}, ErrReviewRating},
		{"six stars", f.order(db.EscrowStateCompleted, time.Hour), f.buyer.ID, ReviewInput{Rating: 6}, ErrReviewRating},
	}
	for _, tc := range cases {
		if _, err := f.orders.ReviewOrder(ctx, tc.order.ID, tc.by, tc.in); !errors.Is(err, tc.want) {
			t.Errorf("%s: err = %v, want %v", tc.name, err, tc.want)
		}
	}

	// Refunded and mediator-released trades can be reviewed too.
	for _, state := range []db.EscrowState{db.EscrowStateRefunded, db.EscrowStateReleasedManual} {
		if _, err := f.orders.ReviewOrder(ctx, f.order(state, time.Hour).ID, f.buyer.ID, ReviewInput{Rating: 2}); err != nil {
			t.Errorf("%s: %v", state, err)
		}
	}
	// A long comment is cut to 1,000 characters.
	long := strings.Repeat("é", 1500)
	review, err := f.orders.ReviewOrder(ctx, f.order(db.EscrowStateCompleted, time.Hour).ID, f.buyer.ID, ReviewInput{Rating: 5, Comment: long})
	if err != nil || len([]rune(review.Comment)) != maxReviewComment {
		t.Errorf("long comment: %d characters, %v", len([]rune(review.Comment)), err)
	}
	if f.seller.RatingCount != 3 || f.seller.RatingAvg != 3 {
		t.Errorf("seller rating = %.2f from %d, want 3.00 from 3", f.seller.RatingAvg, f.seller.RatingCount)
	}

	// Strangers can't see an order's review.
	if _, err := f.orders.OrderReview(ctx, review.ID, stranger); err == nil {
		t.Error("OrderReview with a review ID found an order")
	}
}

func TestSellerRepliesOnce(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()
	order := f.order(db.EscrowStateCompleted, time.Hour)
	if _, err := f.orders.ReplyToReview(ctx, order.ID, f.seller.ID, "Thanks!"); !errors.Is(err, ErrReviewNotFound) {
		t.Errorf("reply before a review: %v", err)
	}
	if _, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 3, Comment: "Box was dented."}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.orders.ReplyToReview(ctx, order.ID, f.buyer.ID, "Me again"); !errors.Is(err, ErrReviewReplyOwner) {
		t.Errorf("buyer replying: %v", err)
	}
	if _, err := f.orders.ReplyToReview(ctx, order.ID, f.seller.ID, "   "); !errors.Is(err, ErrReviewReplyText) {
		t.Errorf("empty reply: %v", err)
	}
	review, err := f.orders.ReplyToReview(ctx, order.ID, f.seller.ID, "Sorry about the box, the phone was fine.")
	if err != nil || review.Reply != "Sorry about the box, the phone was fine." || review.RepliedAt == nil {
		t.Fatalf("reply = %+v, %v", review, err)
	}
	if _, err := f.orders.ReplyToReview(ctx, order.ID, f.seller.ID, "Another"); !errors.Is(err, ErrReviewReplied) {
		t.Errorf("second reply: %v", err)
	}
}

func TestSellerReviewsArePublicAndHidingKeepsTheStars(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()

	view, err := f.orders.SellerReviews(ctx, f.seller.ID, 1)
	if err != nil || view.RatingCount != 0 || view.RatingAvg != 0 || len(view.Reviews) != 0 {
		t.Fatalf("no reviews yet: %+v, %v", view, err)
	}
	if view.Seller == nil || view.Seller.DisplayName != "Tunde Gadgets" || view.Seller.RatingAvg != 0 {
		t.Errorf("seller = %+v; the 5.00 saved before any review must not show", view.Seller)
	}

	first := f.order(db.EscrowStateCompleted, 2*time.Hour)
	second := f.order(db.EscrowStateCompleted, time.Hour)
	if _, err := f.orders.ReviewOrder(ctx, first.ID, f.buyer.ID, ReviewInput{Rating: 1, Comment: "Rude words here"}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.orders.ReviewOrder(ctx, second.ID, f.buyer.ID, ReviewInput{Rating: 4}); err != nil {
		t.Fatal(err)
	}
	f.orders.Reviews[first.ID].CreatedAt = time.Now().Add(-time.Minute) // clocks can give both the same time
	if _, err := f.orders.ReplyToReview(ctx, first.ID, f.seller.ID, "That's not fair"); err != nil {
		t.Fatal(err)
	}

	rude := f.orders.Reviews[first.ID]
	if _, err := f.orders.HideReview(rude.ID, uuid.New(), "short"); !errors.Is(err, ErrReviewHideReason) {
		t.Errorf("short reason: %v", err)
	}
	if _, err := f.orders.HideReview(rude.ID, uuid.New(), "Insults the seller by name"); err != nil {
		t.Fatal(err)
	}

	view, _ = f.orders.SellerReviews(ctx, f.seller.ID, 1)
	if view.RatingCount != 2 || view.RatingAvg != 2.5 || view.Stars != [5]int{1, 0, 0, 1, 0} || view.CompletedSales != 2 {
		t.Errorf("summary = avg %.2f count %d stars %v sales %d", view.RatingAvg, view.RatingCount, view.Stars, view.CompletedSales)
	}
	if len(view.Reviews) != 2 || view.Reviews[0].Rating != 4 {
		t.Fatalf("reviews = %+v, want newest first", view.Reviews)
	}
	hidden := view.Reviews[1]
	if !hidden.Hidden || hidden.Comment != "" || hidden.Reply != "" || hidden.Rating != 1 {
		t.Errorf("hidden review shows %+v", hidden)
	}
	if _, err := f.orders.SellerReviews(ctx, uuid.New(), 1); !errors.Is(err, ErrSellerNotFound) {
		t.Errorf("unknown seller: %v", err)
	}
}

func TestReportedReviewIsHiddenFromTheReportsQueue(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()
	moderation := NewModerationService(f.auth, nil, f.orders, nil)
	order := f.order(db.EscrowStateCompleted, time.Hour)
	review, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 1, Comment: "Abusive text"})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := moderation.CreateReport(ctx, f.buyer.ID, CreateReportInput{TargetType: db.ReportTargetReview, TargetID: review.ID,
		Category: db.ReportAbusive, Reason: "Reporting my own review"}); !errors.Is(err, ErrReportSelf) {
		t.Errorf("buyer reporting their own review: %v", err)
	}
	if _, err := moderation.CreateReport(ctx, f.seller.ID, CreateReportInput{TargetType: db.ReportTargetReview, TargetID: uuid.New(),
		Category: db.ReportAbusive, Reason: "This review insults me"}); !errors.Is(err, ErrReportTargetMissing) {
		t.Errorf("unknown review: %v", err)
	}
	report, err := moderation.CreateReport(ctx, f.seller.ID, CreateReportInput{TargetType: db.ReportTargetReview, TargetID: review.ID,
		Category: db.ReportAbusive, Reason: "This review insults me"})
	if err != nil || report.TargetUserID != f.buyer.ID {
		t.Fatalf("report = %+v, %v", report, err)
	}

	views, _, _ := moderation.ListReportsForAdmin(ctx, "open", 1, 25)
	if len(views) != 1 || views[0].Review == nil || views[0].Review.Comment != "Abusive text" || views[0].ReviewSellerName != "Tunde Bello" {
		t.Fatalf("queue = %+v", views)
	}

	adminID := uuid.New()
	if _, err := moderation.ResolveReport(ctx, adminID, report.ID, ResolveReportInput{Action: ReportActionRemoveListing, Notes: "Not a listing report"}); !errors.Is(err, ErrReportAction) {
		t.Errorf("remove_listing on a review: %v", err)
	}
	result, err := moderation.ResolveReport(ctx, adminID, report.ID, ResolveReportInput{Action: ReportActionHideReview, Notes: "Abusive language about the seller"})
	if err != nil || result.Report.Outcome != db.ReportOutcomeReviewHidden {
		t.Fatalf("hide: %+v, %v", result, err)
	}
	stored := f.orders.Reviews[order.ID]
	if stored.HiddenAt == nil || stored.HiddenReason != "Abusive language about the seller" || *stored.HiddenBy != adminID {
		t.Errorf("stored review = %+v", stored)
	}
	if f.seller.RatingCount != 1 || f.seller.RatingAvg != 1 {
		t.Errorf("hiding changed the rating: %.2f from %d", f.seller.RatingAvg, f.seller.RatingCount)
	}
}

func TestRecountSellerRatingsClearsRatingsWithNoReviews(t *testing.T) {
	f := newReviewFixture(t)
	f.orders.RecountSellerRatings()
	if f.seller.RatingAvg != 0 || f.seller.RatingCount != 0 {
		t.Errorf("seller with no reviews = %.2f from %d", f.seller.RatingAvg, f.seller.RatingCount)
	}
	f.orders.Reviews[uuid.New()] = &db.Review{ID: uuid.New(), SellerID: f.seller.ID, Rating: 5}
	f.orders.Reviews[uuid.New()] = &db.Review{ID: uuid.New(), SellerID: f.seller.ID, Rating: 4}
	f.orders.Reviews[uuid.New()] = &db.Review{ID: uuid.New(), SellerID: f.seller.ID, Rating: 4}
	f.orders.RecountSellerRatings()
	if f.seller.RatingAvg != 4.33 || f.seller.RatingCount != 3 {
		t.Errorf("seller = %.2f from %d, want 4.33 from 3", f.seller.RatingAvg, f.seller.RatingCount)
	}
}

// Reviews are public, so they can't carry what the trade chat hides; ones
// saved before that rule have it hidden when shown.
func TestReviewsRefuseContactDetails(t *testing.T) {
	f := newReviewFixture(t)
	ctx := context.Background()
	order := f.order(db.EscrowStateCompleted, time.Hour)

	for _, comment := range []string{
		"Great phone, call me on 08030000000",
		"Email me at buyer@example.com",
		"See https://example.com/deal",
		"Pay into 0123456789 next time",
	} {
		if _, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 5, Comment: comment}); !errors.Is(err, ErrReviewContact) {
			t.Errorf("%q: err = %v, want ErrReviewContact", comment, err)
		}
	}
	if _, err := f.orders.ReviewOrder(ctx, order.ID, f.buyer.ID, ReviewInput{Rating: 5, Comment: "Phone as described, 128 GB, 2 days."}); err != nil {
		t.Fatalf("plain review refused: %v", err)
	}
	if _, err := f.orders.ReplyToReview(ctx, order.ID, f.seller.ID, "Thanks! WhatsApp 0803 000 0000 for more"); !errors.Is(err, ErrReviewContact) {
		t.Errorf("reply with a phone: err = %v, want ErrReviewContact", err)
	}

	// A review saved before the rule still holds a number: it's hidden on show.
	f.orders.Reviews[order.ID].Comment = "call me on 08030000000"
	view, err := f.orders.SellerReviews(ctx, f.seller.ID, 1)
	if err != nil || len(view.Reviews) != 1 {
		t.Fatalf("reviews: %+v, %v", view, err)
	}
	if got := view.Reviews[0].Comment; strings.Contains(got, "08030000000") || !strings.Contains(got, "HIDDEN") {
		t.Errorf("old review shown as %q; the number must be hidden", got)
	}
}
