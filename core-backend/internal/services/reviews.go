package services

import (
	"context"
	"errors"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Seller ratings and reviews. Once a paid order has ended (the money went to
// the seller, or back to the buyer), its buyer can rate the seller once, with
// 1 to 5 stars and an optional comment, for reviewWindow. The seller can
// answer it once, publicly. A seller's rating is the average of every review
// they have had; an admin hiding a review after a report hides its words, not
// its stars.

const (
	reviewWindow      = 60 * 24 * time.Hour
	maxReviewComment  = 1000
	maxReviewReply    = 1000
	minHideReason     = 10
	sellerReviewsPage = 10
)

var (
	ErrReviewNotYours   = errors.New("only the buyer of this order can review the seller")
	ErrReviewNotEnded   = errors.New("you can review the seller once the trade has ended")
	ErrReviewWindow     = errors.New("reviews can be left for 60 days after a trade ends")
	ErrReviewExists     = errors.New("you've already reviewed this trade")
	ErrReviewRating     = errors.New("choose from 1 to 5 stars")
	ErrReviewNotFound   = errors.New("review not found")
	ErrReviewReplyOwner = errors.New("only the seller can answer this review")
	ErrReviewReplied    = errors.New("you've already answered this review")
	ErrReviewReplyText  = errors.New("write your answer")
	ErrReviewHidden     = errors.New("this review has been hidden")
	ErrReviewHideReason = errors.New("write at least 10 characters about why the review is hidden")
	// ErrReviewContact: reviews and answers are public, so they can't carry
	// what the trade chat hides (phone numbers, emails, links, bank account
	// numbers).
	ErrReviewContact = errors.New("take out phone numbers, email addresses, links and bank account numbers: reviews are public, and trades stay inside Scrowpoint")
)

// reviewableStates are the ends of a paid order: the money was released to
// the seller, or refunded to the buyer.
var reviewableStates = map[db.EscrowState]bool{
	db.EscrowStateCompleted:      true,
	db.EscrowStateReleasedManual: true,
	db.EscrowStateRefunded:       true,
}

// OrderReviewView is an order's review as its buyer or seller sees it in the
// escrow room. CanReview is true while the buyer may still write one, until
// ReviewableUntil; CanReply while the seller may still answer it.
type OrderReviewView struct {
	Review          *db.PublicReview `json:"review,omitempty"`
	CanReview       bool             `json:"canReview"`
	ReviewableUntil *time.Time       `json:"reviewableUntil,omitempty"`
	CanReply        bool             `json:"canReply"`
}

// ReviewInput is the buyer's rating and optional comment.
type ReviewInput struct {
	Rating  int    `json:"rating"`
	Comment string `json:"comment"`
}

// SellerReviewsView is a page of a seller's reviews, newest first, with the
// rating they add up to and how many of each star rating they have had.
type SellerReviewsView struct {
	SellerID uuid.UUID        `json:"sellerId"`
	Seller   *db.PublicSeller `json:"seller"`
	// CompletedSales counts the seller's orders that ended with the money
	// released to them.
	CompletedSales int               `json:"completedSales"`
	RatingAvg      float64           `json:"ratingAvg"`
	RatingCount    int               `json:"ratingCount"`
	Stars          [5]int            `json:"stars"` // Stars[0] is 1 star, Stars[4] 5 stars
	Reviews        []db.PublicReview `json:"reviews"`
	Total          int               `json:"total"`
	Page           int               `json:"page"`
}

// reviewEndedAt is when an order ended, for the review window.
func reviewEndedAt(o *db.Order) time.Time {
	if o.CompletedAt != nil {
		return *o.CompletedAt
	}
	return o.UpdatedAt
}

// reviewOpenLocked says whether the buyer can still review order, and until
// when. The caller holds s.Mu.
func (s *OrderService) reviewOpenLocked(o *db.Order, now time.Time) (bool, *time.Time) {
	if !reviewableStates[o.EscrowState] {
		return false, nil
	}
	until := reviewEndedAt(o).Add(reviewWindow)
	if _, done := s.Reviews[o.ID]; done || now.After(until) {
		return false, &until
	}
	return true, &until
}

// buyerDisplayName is how a review names its buyer: their first name, or
// "A Scrowpoint buyer" once they have gone.
func (s *OrderService) buyerDisplayName(ctx context.Context, buyerID uuid.UUID) string {
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, buyerID); err == nil && u != nil && u.DeletedAt == nil {
			if name := firstName(u.Name); name != "" {
				return name
			}
		}
	}
	return "A Scrowpoint buyer"
}

// orderSellerID is the seller of an order: the seller of its listing.
func (s *OrderService) orderSellerID(ctx context.Context, o *db.Order) (uuid.UUID, string) {
	listing, err := s.listingService.listingForOrder(ctx, o.ListingID)
	if err != nil || listing == nil {
		return uuid.Nil, ""
	}
	return listing.SellerID, strings.TrimSpace(listing.Brand + " " + listing.Model)
}

// OrderReview is an order's review for its buyer or seller (or staff).
func (s *OrderService) OrderReview(ctx context.Context, orderID, userID uuid.UUID) (*OrderReviewView, error) {
	s.Mu.RLock()
	o, ok := s.OrdersByID[orderID]
	if !ok || o.DeletedAt != nil {
		s.Mu.RUnlock()
		return nil, errors.New("order not found")
	}
	order := *o
	var review *db.Review
	if r, ok := s.Reviews[orderID]; ok {
		copied := *r
		review = &copied
	}
	open, until := s.reviewOpenLocked(o, time.Now())
	s.Mu.RUnlock()

	sellerID, _ := s.orderSellerID(ctx, &order)
	isBuyer, isSeller := order.BuyerID == userID, sellerID == userID
	if !isBuyer && !isSeller {
		user, err := s.authService.GetUserByID(ctx, userID)
		if err != nil || user == nil || !db.IsStaffRole(user.Role) {
			return nil, errors.New("forbidden: unauthorized access to order")
		}
	}

	view := &OrderReviewView{CanReview: isBuyer && open}
	if review == nil {
		if isBuyer && until != nil {
			view.ReviewableUntil = until
		}
		return view, nil
	}
	public := publicReview(*review, s.buyerDisplayName(ctx, review.BuyerID))
	view.Review = &public
	view.CanReply = isSeller && review.Reply == "" && review.HiddenAt == nil
	return view, nil
}

// ReviewOrder records the buyer's review of the seller and updates the
// seller's rating.
func (s *OrderService) ReviewOrder(ctx context.Context, orderID, buyerID uuid.UUID, in ReviewInput) (*db.PublicReview, error) {
	if in.Rating < 1 || in.Rating > 5 {
		return nil, ErrReviewRating
	}
	comment := clipRunes(strings.TrimSpace(in.Comment), maxReviewComment)
	if hasContactDetails(comment) {
		return nil, ErrReviewContact
	}

	s.Mu.RLock()
	o, ok := s.OrdersByID[orderID]
	var order db.Order
	if ok {
		order = *o
	}
	s.Mu.RUnlock()
	if !ok || order.DeletedAt != nil {
		return nil, errors.New("order not found")
	}
	if order.BuyerID != buyerID {
		return nil, ErrReviewNotYours
	}
	sellerID, item := s.orderSellerID(ctx, &order)
	if sellerID == uuid.Nil {
		return nil, errors.New("order not found")
	}

	now := time.Now()
	s.Mu.Lock()
	o, ok = s.OrdersByID[orderID]
	if !ok {
		s.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if _, done := s.Reviews[orderID]; done {
		s.Mu.Unlock()
		return nil, ErrReviewExists
	}
	if !reviewableStates[o.EscrowState] {
		s.Mu.Unlock()
		return nil, ErrReviewNotEnded
	}
	if now.After(reviewEndedAt(o).Add(reviewWindow)) {
		s.Mu.Unlock()
		return nil, ErrReviewWindow
	}
	review := &db.Review{
		ID: uuid.New(), OrderID: orderID, ListingID: o.ListingID, SellerID: sellerID, BuyerID: buyerID,
		Rating: in.Rating, Comment: comment, Item: item, CreatedAt: now,
	}
	s.Reviews[orderID] = review
	// The rating is set before s.Mu is let go, so two reviews of one seller
	// can't leave it at the older count.
	s.setSellerRating(sellerID)
	saved := *review
	snapshot := *o
	s.Mu.Unlock()

	public := publicReview(saved, s.buyerDisplayName(ctx, buyerID))
	if s.events != nil {
		snapshot.Listing, _ = s.listingService.listingForOrder(ctx, snapshot.ListingID)
		s.events.emit(Event{Kind: EventReviewPosted, Order: &snapshot, UserID: sellerID, Amount: float64(in.Rating), Text: comment})
	}
	return &public, nil
}

// ReplyToReview records the seller's one public answer to the review of
// their order.
func (s *OrderService) ReplyToReview(ctx context.Context, orderID, sellerID uuid.UUID, text string) (*db.PublicReview, error) {
	text = clipRunes(strings.TrimSpace(text), maxReviewReply)
	if hasContactDetails(text) {
		return nil, ErrReviewContact
	}
	if text == "" {
		return nil, ErrReviewReplyText
	}
	now := time.Now()
	s.Mu.Lock()
	r, ok := s.Reviews[orderID]
	if !ok {
		s.Mu.Unlock()
		return nil, ErrReviewNotFound
	}
	if r.SellerID != sellerID {
		s.Mu.Unlock()
		return nil, ErrReviewReplyOwner
	}
	if r.HiddenAt != nil {
		s.Mu.Unlock()
		return nil, ErrReviewHidden
	}
	if r.Reply != "" {
		s.Mu.Unlock()
		return nil, ErrReviewReplied
	}
	r.Reply, r.RepliedAt = text, &now
	saved := *r
	s.Mu.Unlock()

	public := publicReview(saved, s.buyerDisplayName(ctx, saved.BuyerID))
	return &public, nil
}

// reviewByID finds a review by its own ID.
func (s *OrderService) reviewByID(reviewID uuid.UUID) (db.Review, bool) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for _, r := range s.Reviews {
		if r.ID == reviewID {
			return *r, true
		}
	}
	return db.Review{}, false
}

// HideReview hides a review's comment and the seller's reply from everyone
// (after a report). Its stars still count towards the seller's rating.
func (s *OrderService) HideReview(reviewID, adminID uuid.UUID, reason string) (*db.Review, error) {
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) < minHideReason {
		return nil, ErrReviewHideReason
	}
	now := time.Now()
	s.Mu.Lock()
	defer s.Mu.Unlock()
	for _, r := range s.Reviews {
		if r.ID != reviewID {
			continue
		}
		if r.HiddenAt == nil {
			r.HiddenAt, r.HiddenReason, r.HiddenBy = &now, reason, &adminID
		}
		saved := *r
		return &saved, nil
	}
	return nil, ErrReviewNotFound
}

// ErrSellerNotFound: no customer account has that ID.
var ErrSellerNotFound = errors.New("seller not found")

// SellerReviews is a page of a seller's reviews, newest first, for anyone.
func (s *OrderService) SellerReviews(ctx context.Context, sellerID uuid.UUID, page int) (*SellerReviewsView, error) {
	seller, err := s.authService.GetUserByID(ctx, sellerID)
	if err != nil || seller == nil || seller.DeletedAt != nil || db.IsStaffRole(seller.Role) {
		return nil, ErrSellerNotFound
	}

	s.Mu.RLock()
	list := make([]db.Review, 0)
	for _, r := range s.Reviews {
		if r.SellerID == sellerID {
			list = append(list, *r)
		}
	}
	sales := 0
	for _, id := range s.OrdersBySeller[sellerID] {
		if o, ok := s.OrdersByID[id]; ok && o.DeletedAt == nil &&
			(o.EscrowState == db.EscrowStateCompleted || o.EscrowState == db.EscrowStateReleasedManual) {
			sales++
		}
	}
	s.Mu.RUnlock()

	view := &SellerReviewsView{SellerID: sellerID, Seller: db.NewPublicSeller(seller), CompletedSales: sales,
		Reviews: []db.PublicReview{}, Total: len(list)}
	sum := 0
	for _, r := range list {
		view.Stars[r.Rating-1]++
		sum += r.Rating
	}
	view.RatingCount = len(list)
	view.RatingAvg = averageRating(sum, len(list))

	sort.Slice(list, func(i, j int) bool {
		if !list[i].CreatedAt.Equal(list[j].CreatedAt) {
			return list[i].CreatedAt.After(list[j].CreatedAt)
		}
		return list[i].ID.String() < list[j].ID.String()
	})
	if page < 1 {
		page = 1
	}
	view.Page = page
	start := min((page-1)*sellerReviewsPage, len(list))
	end := min(start+sellerReviewsPage, len(list))
	for _, r := range list[start:end] {
		view.Reviews = append(view.Reviews, publicReview(r, s.buyerDisplayName(ctx, r.BuyerID)))
	}
	return view, nil
}

// sellerRatingLocked adds up a seller's reviews. The caller holds s.Mu.
func (s *OrderService) sellerRatingLocked(sellerID uuid.UUID) (float64, int) {
	sum, count := 0, 0
	for _, r := range s.Reviews {
		if r.SellerID == sellerID {
			sum += r.Rating
			count++
		}
	}
	return averageRating(sum, count), count
}

// RecountSellerRatings sets every account's rating from the reviews it has:
// accounts made before reviews existed showed 5.00 from no reviews.
func (s *OrderService) RecountSellerRatings() {
	s.Mu.RLock()
	sums, counts := map[uuid.UUID]int{}, map[uuid.UUID]int{}
	for _, r := range s.Reviews {
		sums[r.SellerID] += r.Rating
		counts[r.SellerID]++
	}
	s.Mu.RUnlock()
	if s.authService == nil {
		return
	}
	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	for id, u := range s.authService.UsersByID {
		u.RatingAvg, u.RatingCount = averageRating(sums[id], counts[id]), counts[id]
	}
}

// setSellerRating stores a seller's rating on their account. The caller
// holds s.Mu.
func (s *OrderService) setSellerRating(sellerID uuid.UUID) {
	if s.authService == nil {
		return
	}
	avg, count := s.sellerRatingLocked(sellerID)
	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	if u, ok := s.authService.UsersByID[sellerID]; ok {
		u.RatingAvg, u.RatingCount = avg, count
	}
}

// averageRating is sum/count to 2 decimal places, and 0 with no reviews.
func averageRating(sum, count int) float64 {
	if count == 0 {
		return 0
	}
	return math.Round(float64(sum)/float64(count)*100) / 100
}

func clipRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return strings.TrimSpace(string(r[:n]))
	}
	return s
}

// hasContactDetails reports whether text carries anything the trade chat
// would hide.
func hasContactDetails(text string) bool {
	_, found, _ := SanitizeTradeChatMessage(text)
	return found
}

// publicReview is a review as everyone sees it. Reviews saved before
// contact details were refused have them hidden here, the way the trade
// chat hides them.
func publicReview(r db.Review, buyerName string) db.PublicReview {
	out := r.Public(buyerName)
	out.Comment, _, _ = SanitizeTradeChatMessage(out.Comment)
	out.Reply, _, _ = SanitizeTradeChatMessage(out.Reply)
	return out
}
