package emails

import (
	"strconv"
	"strings"
	"time"
)

// Ship-by deadline emails (M10 step 3): reminders to the seller, the one
// request for 2 more days, and a cancel for a missed deadline, which holds
// the money for 24 hours before the buyer is refunded.

// strikeLine says where the seller stands: "This is strike 1 of 3 in 90 days."
func strikeLine(strikes, limit int) string {
	if limit <= 0 {
		limit = 3
	}
	return "This is strike " + strconv.Itoa(strikes) + " of " + strconv.Itoa(limit) + " in 90 days."
}

// OrderShipByReminder tells the seller the time to send a paid order is
// running out (24 or 6 hours left).
type OrderShipByReminder struct {
	orders
	SellerName string
	Order      Order
	ShipBy     time.Time
	Hours      int
	// CanExtend: they haven't asked for more time yet.
	CanExtend bool
}

func (OrderShipByReminder) Name() string { return "order_ship_by_reminder" }

func (e OrderShipByReminder) Build(links Links) (string, Content) {
	hours := strconv.Itoa(e.Hours) + " hours"
	paras := []string{
		"Send " + e.Order.itemOr("the order") + " by " + When(e.ShipBy) + ", and add the courier and tracking number in the escrow room when you do.",
		"If it isn't sent by then, the buyer can cancel and get everything back, and you get a strike. 3 strikes in 90 days pauses your listings.",
	}
	if e.CanExtend {
		paras = append(paras, "Need more time? Before the deadline you can ask the buyer once for 2 more days, from the escrow room.")
	}
	return hours + " left to send order " + e.Order.ref(), Content{
		Preheader:  "Send it by " + When(e.ShipBy) + ".",
		Heading:    hours + " left to send it",
		Greeting:   greet(e.SellerName),
		Paragraphs: paras,
		Details:    append(e.Order.details(), Detail{Label: "Send by", Value: When(e.ShipBy)}),
		Action:     e.Order.room(links),
	}
}

// ShipExtensionRequested asks the buyer to accept or decline the seller's
// request for 2 more days.
type ShipExtensionRequested struct {
	orders
	BuyerName string
	Order     Order
	// Reason says why in plain words ("a public holiday", or the seller's note).
	Reason    string
	ShipBy    time.Time
	NewShipBy time.Time
	AnswerBy  time.Time
}

func (ShipExtensionRequested) Name() string { return "order_ship_extension_requested" }

func (e ShipExtensionRequested) Build(links Links) (string, Content) {
	reason := strings.TrimSpace(e.Reason)
	if reason == "" {
		reason = "they need a little more time"
	}
	return "The seller asked for 2 more days to send order " + e.Order.ref(), Content{
		Preheader: "Accept or decline by " + When(e.AnswerBy) + ".",
		Heading:   "The seller asked for 2 more days",
		Greeting:  greet(e.BuyerName),
		Paragraphs: []string{
			"The seller of " + e.Order.itemOr("your order") + " asked for 2 more days to send it: " + reason + ".",
			"If you accept, they have until " + When(e.NewShipBy) + ". If you decline, it stays " + When(e.ShipBy) + ", and once that passes you can cancel and get everything back.",
		},
		Details: append(e.Order.details(), Detail{Label: "Answer by", Value: When(e.AnswerBy)}),
		Action:  &Action{Label: "Answer in the escrow room", URL: links.URL("/escrow/" + e.Order.ID)},
		Note:    "If you don't answer by " + When(e.AnswerBy) + ", the 2 days are given. Your money stays in escrow either way.",
	}
}

// ShipExtensionAnswered tells the seller what happened to their request for
// more time, and the buyer when it was given because they didn't answer.
type ShipExtensionAnswered struct {
	orders
	UserName string
	Role     Role
	Order    Order
	// Outcome is "accepted", "declined" or "auto_granted".
	Outcome string
	// ShipBy is the deadline now.
	ShipBy time.Time
}

func (ShipExtensionAnswered) Name() string { return "order_ship_extension_answered" }

func (e ShipExtensionAnswered) Build(links Links) (string, Content) {
	rows := append(e.Order.details(), Detail{Label: "Send by", Value: When(e.ShipBy)})
	if e.Role == Buyer {
		return "The seller of order " + e.Order.ref() + " has 2 more days", Content{
			Preheader:  "They now have until " + When(e.ShipBy) + ".",
			Heading:    "The seller has 2 more days",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"You didn't answer the seller's request for more time within 12 hours, so they have until " + When(e.ShipBy) + " to send " + e.Order.itemOr("your order") + ". Your money stays in escrow.", "If it isn't sent by then, you can cancel and get everything back."},
			Details:    rows,
			Action:     e.Order.room(links),
		}
	}
	switch e.Outcome {
	case "declined":
		return "The buyer said no to more time: send order " + e.Order.ref() + " by " + When(e.ShipBy), Content{
			Preheader:  "The deadline stays " + When(e.ShipBy) + ".",
			Heading:    "The buyer said no to more time",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"The buyer declined your request for 2 more days, so send " + e.Order.itemOr("the order") + " by " + When(e.ShipBy) + ".", "If it isn't sent by then, the buyer can cancel and get everything back, and you get a strike. If you can't send it, you can cancel it yourself from the escrow room."},
			Details:    rows,
			Action:     e.Order.room(links),
		}
	case "auto_granted":
		return "You have 2 more days to send order " + e.Order.ref(), Content{
			Preheader:  "Send it by " + When(e.ShipBy) + ".",
			Heading:    "You have 2 more days",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"The buyer didn't answer within 12 hours, so the 2 days are yours. Send " + e.Order.itemOr("the order") + " by " + When(e.ShipBy) + ".", "This was your one extension: there's no more time after this."},
			Details:    rows,
			Action:     e.Order.room(links),
		}
	}
	return "The buyer gave you 2 more days to send order " + e.Order.ref(), Content{
		Preheader:  "Send it by " + When(e.ShipBy) + ".",
		Heading:    "The buyer gave you 2 more days",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"The buyer accepted your request. Send " + e.Order.itemOr("the order") + " by " + When(e.ShipBy) + ".", "This was your one extension: there's no more time after this."},
		Details:    rows,
		Action:     e.Order.room(links),
	}
}

// ShipCancelStarted tells both sides an order was cancelled because it
// wasn't sent in time. The money stays in escrow for 24 hours, while the
// seller can show proof they sent it before the cancel.
type ShipCancelStarted struct {
	orders
	UserName string
	Role     Role
	Order    Order
	// Automatic: the buyer didn't cancel; it cancelled itself 2 days after
	// the deadline.
	Automatic   bool
	CancelledAt time.Time
	ObjectBy    time.Time
	// Refund is everything the buyer paid (buyer's email).
	Refund string
}

func (ShipCancelStarted) Name() string { return "order_ship_cancel_started" }

func (e ShipCancelStarted) Build(links Links) (string, Content) {
	rows := append(e.Order.details(), Detail{Label: "Cancelled", Value: When(e.CancelledAt)}, Detail{Label: "Proof by", Value: When(e.ObjectBy)})
	if e.Role == Seller {
		why := "The buyer cancelled order " + e.Order.ref() + " because the time to send it ran out."
		if e.Automatic {
			why = "Order " + e.Order.ref() + " wasn't sent within 2 days of the deadline, so we cancelled it."
		}
		return "Order cancelled: shipping time ran out", Content{
			Preheader: "If you already sent it, show proof within 24 hours. If you haven't, don't send it.",
			Heading:   "Order cancelled: shipping time ran out",
			Greeting:  greet(e.UserName),
			Paragraphs: []string{
				why,
				"If you already sent it, show proof within 24 hours. If you haven't, don't send it.",
				"To show proof, upload a photo of the waybill or courier receipt in the escrow room by " + When(e.ObjectBy) + ". Its date must be before the cancel, " + When(e.CancelledAt) + ".",
				"After the 24 hours, the buyer is refunded everything they paid and you get a strike (3 in 90 days pauses your listings). Proof sent after the 24 hours can't stop the refund.",
			},
			Details: rows,
			Action:  &Action{Label: "Show proof in the escrow room", URL: links.URL("/escrow/" + e.Order.ID)},
		}
	}
	subject, heading := "Order "+e.Order.ref()+" is cancelled: your refund is on its way", "Your order is cancelled"
	why := "You cancelled " + e.Order.itemOr("your order") + " because the seller didn't send it in time."
	if e.Automatic {
		subject, heading = "We cancelled order "+e.Order.ref()+": it wasn't sent", "We cancelled your order"
		why = "The seller didn't send " + e.Order.itemOr("your order") + " within 2 days of the deadline, so we cancelled it for you."
	}
	refund := e.Refund
	if refund == "" {
		refund = "Everything you paid"
	}
	return subject, Content{
		Preheader: refund + " comes back to you after 24 hours.",
		Heading:   heading,
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			why,
			refund + ", including our fee, is refunded on " + When(e.ObjectBy) + ". Until then it stays in escrow, in case the seller shows proof they sent it before the cancel.",
			"If the gadget arrives in the meantime and you want to keep it, tap \"I got it, keep the order\" in the escrow room.",
		},
		Details: rows,
		Action:  e.Order.room(links),
		Note:    "The refund goes back to the card or bank account you paid with. Card refunds can take 5 to 10 working days to show.",
	}
}

// ShipCancelObjected tells the buyer the seller showed proof they sent it
// before the cancel, so the order is on its way again.
type ShipCancelObjected struct {
	orders
	BuyerName string
	Order     Order
	ShippedOn time.Time
	Courier   string
	Tracking  string
}

func (ShipCancelObjected) Name() string { return "order_ship_cancel_objected" }

func (e ShipCancelObjected) Build(links Links) (string, Content) {
	rows := append(e.Order.details(), Detail{Label: "Sent on", Value: When(e.ShippedOn)})
	if e.Courier != "" {
		rows = append(rows, Detail{Label: "Courier", Value: e.Courier})
	}
	if e.Tracking != "" {
		rows = append(rows, Detail{Label: "Tracking", Value: e.Tracking})
	}
	return "The seller showed proof order " + e.Order.ref() + " was sent", Content{
		Preheader: "The cancel is off and your money stays in escrow.",
		Heading:   "The seller says it's on its way",
		Greeting:  greet(e.BuyerName),
		Paragraphs: []string{
			"The seller uploaded a waybill dated " + When(e.ShippedOn) + ", before the order was cancelled. So the cancel is off and " + e.Order.itemOr("your order") + " is on its way again. Your money stays in escrow.",
			"When it arrives, confirm in the escrow room to start your 48-hour inspection.",
		},
		Details: rows,
		Action:  e.Order.room(links),
		After:   []string{"If the proof looks wrong (a tracking number that doesn't work, a photo you can't read), tap \"This isn't right\" in the escrow room. A mediator will look at it, and the money stays held until they decide."},
	}
}

// ShipCancelKept tells the seller the buyer got the gadget after the cancel
// and kept the order: no refund, no strike, and the inspection has started.
type ShipCancelKept struct {
	orders
	SellerName     string
	Order          Order
	InspectionEnds time.Time
}

func (ShipCancelKept) Name() string { return "order_ship_cancel_kept" }

func (e ShipCancelKept) Build(links Links) (string, Content) {
	return "The buyer got order " + e.Order.ref() + " and is keeping it", Content{
		Preheader: "The cancel is off. No strike.",
		Heading:   "The buyer is keeping the order",
		Greeting:  greet(e.SellerName),
		Paragraphs: []string{
			"The buyer says " + e.Order.itemOr("the order") + " arrived after the cancel and they want to keep it, so the cancel is off and there's no strike.",
			"Their 48-hour inspection runs until " + When(e.InspectionEnds) + ". If no problem is reported, you're paid after that.",
		},
		Details: append(e.Order.details(), Detail{Label: "Inspection ends", Value: When(e.InspectionEnds)}),
		Action:  e.Order.room(links),
	}
}

// ShipCancelRefunded tells both sides the 24 hours passed with no valid
// proof: the buyer is refunded everything and the seller gets a strike.
type ShipCancelRefunded struct {
	orders
	UserName string
	Role     Role
	Order    Order
	Refund   string
	// Seller: their strikes in 90 days, this one included, out of Limit;
	// Paused when this one paused their listings.
	Strikes int
	Limit   int
	Paused  bool
}

func (ShipCancelRefunded) Name() string { return "order_ship_cancel_refunded" }

func (e ShipCancelRefunded) Build(links Links) (string, Content) {
	if e.Role == Seller {
		strike := strikeLine(e.Strikes, e.Limit)
		paras := []string{
			"Order " + e.Order.ref() + " wasn't sent, and no proof was shown within 24 hours of the cancel, so the buyer was refunded everything they paid.",
			e.Order.itemOr("Your listing") + " is off sale. You can put it back on sale from your listings.",
		}
		subject, heading := "Order "+e.Order.ref()+" refunded: it wasn't sent in time", "The buyer was refunded"
		if e.Paused {
			subject, heading = "Order "+e.Order.ref()+" refunded: your listings are paused", "Your listings are paused"
			paras = append(paras, strike+" That pauses your listings: buyers can't see them and you can't publish new ones until our team has reviewed your account. Reply to this email if you'd like to explain.")
		} else {
			paras = append(paras, strike+" 3 strikes in 90 days pauses your listings.")
		}
		return subject, Content{
			Preheader:  strike,
			Heading:    heading,
			Greeting:   greet(e.UserName),
			Paragraphs: paras,
			Details:    e.Order.details(),
			Action:     &Action{Label: "Your listings", URL: links.URL("/seller/listings")},
		}
	}
	return "Your refund for order " + e.Order.ref() + " is on its way", Content{
		Preheader: "You'll get " + e.Refund + " back, including our fee.",
		Heading:   "Your refund is on its way",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"The seller didn't show proof they sent " + e.Order.itemOr("your order") + ", so we've refunded everything you paid: " + e.Refund + ", including our fee.",
			"It goes back to the card or bank account you paid with. Card refunds can take 5 to 10 working days to show.",
		},
		Details: append([]Detail{{Label: "Refund", Value: e.Refund}}, e.Order.details()...),
		Action:  &Action{Label: "Find another gadget", URL: links.URL("/marketplace")},
		Note:    "If the refund hasn't arrived after 10 working days, reply to this email.",
	}
}
