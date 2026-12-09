package emails

import "time"

// Partial refund offer emails (D5): the seller offers part of the item price
// back so the buyer keeps the device; the buyer accepts or sends it back for
// a full refund. Sent as dispute email.

// DisputeOfferMade asks the buyer to answer the seller's offer.
type DisputeOfferMade struct {
	disputes
	UserName string
	Order    Order
	Amount   string
	Note     string // the seller's note, if any
	Due      time.Time
}

func (DisputeOfferMade) Name() string { return "dispute_offer_made" }

func (e DisputeOfferMade) Build(links Links) (string, Content) {
	rows := append(e.Order.details(), Detail{Label: "Offer", Value: e.Amount + " back, you keep it"})
	if e.Note != "" {
		rows = append(rows, Detail{Label: "Seller's note", Value: e.Note})
	}
	rows = append(rows, Detail{Label: "Answer by", Value: When(e.Due)})
	return "The seller offered " + e.Amount + " back on order " + e.Order.ref(), Content{
		Preheader: "Keep " + e.Order.itemOr("the device") + " and get " + e.Amount + " back, or send it back for a full refund.",
		Heading:   "The seller made you an offer",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"Instead of taking " + e.Order.itemOr("the device") + " back, the seller offers " + e.Amount + " of the price back if you keep it.",
			"Accept it in the escrow room and the refund is on its way. Or decline it and send the device back within 72 hours for a full refund; the seller pays for the return delivery.",
		},
		Details: rows,
		Action:  e.Order.room(links),
		Note:    "If you don't answer by then, we take it that you'd rather send it back.",
	}
}

// DisputeOfferAnswered tells the seller what the buyer did with the offer.
type DisputeOfferAnswered struct {
	disputes
	UserName string
	Order    Order
	Amount   string
	Accepted bool
	// Expired: the buyer didn't answer in time (counts as declined).
	Expired  bool
	ReturnBy time.Time // when declined: the buyer's return deadline
}

func (DisputeOfferAnswered) Name() string { return "dispute_offer_answered" }

func (e DisputeOfferAnswered) Build(links Links) (string, Content) {
	if e.Accepted {
		return "The buyer accepted your offer on order " + e.Order.ref(), Content{
			Preheader:  "They keep it and get " + e.Amount + " back. The rest is paid out to you.",
			Heading:    "The buyer accepted your offer",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"The buyer keeps " + e.Order.itemOr("the device") + " and gets " + e.Amount + " back. The dispute is closed, and the rest of the price (with any delivery fee) is paid out to you."},
			Details:    append(e.Order.details(), Detail{Label: "Refunded to the buyer", Value: e.Amount}),
			Action:     e.Order.room(links),
		}
	}
	lead := "The buyer declined your offer of " + e.Amount + " back."
	if e.Expired {
		lead = "The buyer didn't answer your offer of " + e.Amount + " back within 48 hours."
	}
	rows := e.Order.details()
	if !e.ReturnBy.IsZero() {
		rows = append(rows, Detail{Label: "Return due", Value: When(e.ReturnBy)})
	}
	return "The buyer is sending order " + e.Order.ref() + " back", Content{
		Preheader:  lead,
		Heading:    "The device is coming back",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead + " They're sending " + e.Order.itemOr("the device") + " back for a full refund. When it arrives, check it in the escrow room: if it's the same device in the same condition, the buyer is refunded."},
		Details:    rows,
		Action:     e.Order.room(links),
		Note:       "You pay what the buyer spends sending it back; it comes out of your next payout.",
	}
}
