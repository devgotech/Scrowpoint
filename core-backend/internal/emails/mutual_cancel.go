package emails

import (
	"strconv"
	"time"
)

func itoa(n int) string { return strconv.Itoa(n) }

// OrderCancelRequested tells one side the other asked to cancel a paid order
// that hasn't been sent. Role is who it goes to.
type OrderCancelRequested struct {
	orders
	UserName string
	Role     Role
	Order    Order
	// From is who asked: the other side's public name when known ("Bakare
	// Gadgets"), otherwise empty.
	From string
	Note string
	// AnswerBy is when the request lapses.
	AnswerBy time.Time
}

func (OrderCancelRequested) Name() string { return "order_cancel_requested" }

func (e OrderCancelRequested) Build(links Links) (string, Content) {
	who := e.From
	if who == "" {
		who = "The other side"
	}
	paras := []string{who + " asked to cancel the order for " + e.Order.itemOr("your gadget") + " before it's sent."}
	if e.Role == Seller {
		paras = append(paras, "If you agree, the buyer gets everything back, including our fee, and your listing goes back on sale. There's no strike for you. If you'd rather not, decline and send it as planned.")
	} else {
		paras = append(paras, "If you agree, you get everything back, including our fee, and the seller's listing goes back on sale. If you'd rather not, decline and the order carries on.")
	}
	c := Content{
		Preheader:  "Accept or decline in the escrow room.",
		Heading:    "A request to cancel your order",
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
		Note:       "If nobody answers, the request lapses on its own.",
	}
	if !e.AnswerBy.IsZero() {
		c.Details = append(c.Details, Detail{Label: "Answer by", Value: When(e.AnswerBy)})
	}
	if e.Note != "" {
		c.Quote = &Quote{From: who, Text: e.Note}
	}
	return "Request to cancel order " + e.Order.ref(), c
}

// OrderCancelRequestAnswered tells someone what became of a cancel request:
// declined or lapsed (to the asker), or withdrawn (to the other side).
type OrderCancelRequestAnswered struct {
	orders
	UserName string
	Order    Order
	// Outcome is "declined", "expired" or "withdrawn".
	Outcome string
	// Seller is true when the person reading is the seller.
	Seller bool
}

func (OrderCancelRequestAnswered) Name() string { return "order_cancel_request_answered" }

func (e OrderCancelRequestAnswered) Build(links Links) (string, Content) {
	item := e.Order.itemOr("your order")
	var heading, para, subject string
	switch e.Outcome {
	case "declined":
		subject, heading = "Your cancel request was declined", "Your request to cancel was declined"
		para = "The other side declined your request to cancel the order for " + item + ". The order carries on as normal."
	case "withdrawn":
		subject, heading = "A cancel request was withdrawn", "The request to cancel was withdrawn"
		para = "The other side took back their request to cancel the order for " + item + ". The order carries on as normal, and there's nothing for you to do."
	default:
		subject, heading = "Your cancel request lapsed", "Your request to cancel lapsed"
		para = "Nobody answered your request to cancel the order for " + item + " within 24 hours, so it lapsed. The order carries on as normal. You can ask again from the escrow room."
	}
	return subject + ": order " + e.Order.ref(), Content{
		Preheader:  "The order carries on as normal.",
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: []string{para},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}

// OrderMutualCancelled tells both sides the order was cancelled by agreement
// and the buyer is refunded everything.
type OrderMutualCancelled struct {
	orders
	UserName string
	// Buyer is true when the person reading is the buyer.
	Buyer  bool
	Order  Order
	Refund string
	// BackOnSale: the listing is on the marketplace again.
	BackOnSale bool
}

func (OrderMutualCancelled) Name() string { return "order_mutual_cancelled" }

func (e OrderMutualCancelled) Build(links Links) (string, Content) {
	item := e.Order.itemOr("the order")
	var paras []string
	var act *Action
	if e.Buyer {
		paras = []string{
			"The order for " + item + " is cancelled, as you both agreed. You'll get " + e.Refund + " back, including our fee. It goes back to the card or bank account you paid with. Card refunds can take 5 to 10 working days to show.",
		}
		act = &Action{Label: "Find another gadget", URL: links.URL("/marketplace")}
	} else {
		paras = []string{"The order for " + item + " is cancelled, as you both agreed. The buyer is refunded in full, and you get no strike."}
		if e.BackOnSale {
			paras = append(paras, "Your listing is back on sale.")
		} else {
			paras = append(paras, "Your listing is still off sale, so check it in your listings.")
		}
		act = &Action{Label: "Your listings", URL: links.URL("/seller/listings")}
	}
	rows := e.Order.details()
	if e.Buyer && e.Refund != "" {
		rows = append([]Detail{{Label: "Refund", Value: e.Refund}}, rows...)
	}
	return "Order " + e.Order.ref() + " cancelled by agreement", Content{
		Preheader:  "The buyer is refunded in full.",
		Heading:    "Order cancelled by agreement",
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Details:    rows,
		Action:     act,
	}
}

// SellerStrikeRemoved tells a seller staff removed one of their strikes, and
// when that put their listings live again.
type SellerStrikeRemoved struct {
	orders
	UserName string
	// Strikes is their strikes left in the last 90 days, out of Limit.
	Strikes int
	Limit   int
	// Unpaused: this brought them under the limit and their listings are live again.
	Unpaused bool
}

func (SellerStrikeRemoved) Name() string { return "seller_strike_removed" }

func (e SellerStrikeRemoved) Build(links Links) (string, Content) {
	limit := e.Limit
	if limit <= 0 {
		limit = 3
	}
	paras := []string{"Our team removed one of the strikes on your seller account."}
	subject, heading := "A strike was removed from your account", "A strike was removed"
	if e.Unpaused {
		subject, heading = "A strike was removed and your listings are live again", "Your listings are live again"
		paras = append(paras, "That puts you under the limit, so buyers can see your listings again and you can publish new ones.")
	}
	paras = append(paras, "You now have "+itoa(e.Strikes)+" of "+itoa(limit)+" strikes in the last 90 days.")
	return subject, Content{
		Preheader:  "You have " + itoa(e.Strikes) + " of " + itoa(limit) + " strikes in 90 days.",
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Action:     &Action{Label: "Your listings", URL: links.URL("/seller/listings")},
	}
}
