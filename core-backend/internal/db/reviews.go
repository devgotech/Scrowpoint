package db

import (
	"time"

	"github.com/google/uuid"
)

// ReportTargetReview is a report about a buyer's review of a seller. Its
// TargetID is the review's ID and its TargetUserID the buyer who wrote it.
const ReportTargetReview ReportTargetType = "review"

// ReportOutcomeReviewHidden: the review's comment and reply were hidden.
const ReportOutcomeReviewHidden ReportOutcome = "review_hidden"

// Review is a buyer's rating of the seller once a paid order has ended: one
// per order, 1 to 5 stars and an optional comment. The seller can answer it
// once, publicly. An admin can hide the comment and the reply after a report;
// the stars still count towards the seller's rating.
type Review struct {
	ID        uuid.UUID `json:"id"`
	OrderID   uuid.UUID `json:"orderId"`
	ListingID uuid.UUID `json:"listingId"`
	SellerID  uuid.UUID `json:"sellerId"`
	BuyerID   uuid.UUID `json:"buyerId"`
	Rating    int       `json:"rating"`
	Comment   string    `json:"comment,omitempty"`
	// Item is the listing's brand and model when the review was written.
	Item         string     `json:"item,omitempty"`
	Reply        string     `json:"reply,omitempty"`
	RepliedAt    *time.Time `json:"repliedAt,omitempty"`
	HiddenAt     *time.Time `json:"hiddenAt,omitempty"`
	HiddenReason string     `json:"hiddenReason,omitempty"`
	HiddenBy     *uuid.UUID `json:"hiddenBy,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// publicRating is the rating to show for an account: 0 until it has a
// review.
func publicRating(u *User) float64 {
	if u.RatingCount == 0 {
		return 0
	}
	return u.RatingAvg
}

// PublicReview is what anyone can see of a review: the buyer's first name,
// never their account, and no comment or reply once it has been hidden.
type PublicReview struct {
	ID        uuid.UUID  `json:"id"`
	Rating    int        `json:"rating"`
	Comment   string     `json:"comment,omitempty"`
	Item      string     `json:"item,omitempty"`
	BuyerName string     `json:"buyerName"`
	Reply     string     `json:"reply,omitempty"`
	RepliedAt *time.Time `json:"repliedAt,omitempty"`
	Hidden    bool       `json:"hidden,omitempty"`
	CreatedAt time.Time  `json:"createdAt"`
}

// Public is the review as anyone may see it, with the buyer shown as
// buyerName.
func (r Review) Public(buyerName string) PublicReview {
	out := PublicReview{
		ID: r.ID, Rating: r.Rating, Comment: r.Comment, Item: r.Item, BuyerName: buyerName,
		Reply: r.Reply, RepliedAt: r.RepliedAt, CreatedAt: r.CreatedAt,
	}
	if r.HiddenAt != nil {
		out.Comment, out.Reply, out.RepliedAt, out.Hidden = "", "", nil, true
	}
	return out
}
