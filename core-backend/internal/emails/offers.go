package emails

import "time"

// Partial refund offer emails (D5): part of the item price back while the
// buyer keeps the device. The seller offers it to the buyer, or a mediator
// suggests it to both sides. A no, or no answer, leaves it to a mediator.
// Sent as dispute email.

// DisputeOfferMade asks one side to answer an offer.
type DisputeOfferMade struct {
	disputes
	UserName string
	Role     Role // who this goes to
	Order    Order
	Amount   string
	Note     string // the note with the offer, if any
	// FromMediator: a mediator suggested it (both sides answer); otherwise
	// the seller offered it to the buyer.
	FromMediator bool
	Due          time.Time
}

func (DisputeOfferMade) Name() string { return "dispute_offer_made" }

func (e DisputeOfferMade) Build(links Links) (string, Content) {
	item := e.Order.itemOr("the device")
	offerLabel, noteLabel := "Offer", "Seller's note"
	heading := "The seller made you an offer"
	subject := "The seller offered " + e.Amount + " back on order " + e.Order.ref()
	lead := "Instead of taking " + item + " back, the seller offers " + e.Amount + " of the price back if you keep it."
	if e.FromMediator {
		offerLabel, noteLabel = "Suggestion", "Mediator's note"
		heading = "A mediator suggested a settlement"
		subject = "A mediator suggested a settlement on order " + e.Order.ref()
		lead = "The mediator on your dispute suggests " + e.Amount + " of the price back to the buyer, who keeps " + item + ". The seller gets the rest."
	}
	rows := append(e.Order.details(), Detail{Label: offerLabel, Value: e.Amount + " back, the buyer keeps it"})
	if e.Note != "" {
		rows = append(rows, Detail{Label: noteLabel, Value: e.Note})
	}
	rows = append(rows, Detail{Label: "Answer by", Value: When(e.Due)})
	next := "Accept it in the escrow room and the refund is on its way. Or decline it and a mediator decides."
	if e.FromMediator {
		next = "Accept or decline it in the escrow room. If you both accept, the money is paid out straight away and the dispute closes. Otherwise the mediator decides."
	}
	return subject, Content{
		Preheader:  e.Amount + " back while the buyer keeps " + item + ". Answer by " + When(e.Due) + ".",
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead, next},
		Details:    rows,
		Action:     e.Order.room(links),
		Note:       "If there's no answer by then, a mediator decides.",
	}
}

// DisputeOfferAnswered tells a side how an offer ended: accepted (money paid
// out), or declined or expired (a mediator decides).
type DisputeOfferAnswered struct {
	disputes
	UserName     string
	Role         Role // who this goes to
	Order        Order
	Amount       string
	FromMediator bool
	Accepted     bool
	// Expired: nobody settled it in time (counts as declined).
	Expired bool
}

func (DisputeOfferAnswered) Name() string { return "dispute_offer_answered" }

func (e DisputeOfferAnswered) Build(links Links) (string, Content) {
	item := e.Order.itemOr("the device")
	what := "your offer"
	if e.FromMediator {
		what = "the mediator's suggestion"
	}
	if e.Accepted {
		money := "The rest of the price (with any delivery fee) is paid out to you."
		if e.Role == Buyer {
			money = e.Amount + " is on its way back to you."
		}
		return "The dispute on order " + e.Order.ref() + " is settled", Content{
			Preheader:  "The buyer keeps it and gets " + e.Amount + " back.",
			Heading:    "Settled by agreement",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"Both sides accepted " + what + ". The buyer keeps " + item + " and gets " + e.Amount + " back, and the dispute is closed. " + money},
			Details:    append(e.Order.details(), Detail{Label: "Refunded to the buyer", Value: e.Amount}),
			Action:     e.Order.room(links),
		}
	}
	lead := "The other side declined " + what + " of " + e.Amount + " back."
	if e.Expired {
		lead = "Nobody settled " + what + " of " + e.Amount + " back within 48 hours."
	}
	return "A mediator will decide the dispute on order " + e.Order.ref(), Content{
		Preheader:  lead,
		Heading:    "A mediator will decide",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead + " A mediator now decides with the evidence: a full refund with the device sent back, a release to the seller, or a partial refund. The money stays held until then."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}
