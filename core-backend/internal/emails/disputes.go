package emails

import (
	"time"

	"core-backend/internal/services"
)

// Dispute emails. Sent from disputes@mail.scrowpoint.com with replies going
// to disputes@. The rules are the help centre's: 24 hours for the buyer's
// evidence, 24 hours for the seller to respond, 72 hours to send a return, and
// a mediator decides. (Planned.)

type disputes struct{}

func (disputes) Category() services.EmailCategory { return services.EmailDisputes }

// Role says which side of the order a recipient is on.
type Role string

const (
	Buyer  Role = "buyer"
	Seller Role = "seller"
)

// DisputeOpened goes to both sides when a dispute starts.
type DisputeOpened struct {
	disputes
	UserName string
	Role     Role
	Order    Order
	Reason   string
	Due      time.Time // when this recipient's evidence or response is due
}

func (DisputeOpened) Name() string { return "dispute_opened" }

func (e DisputeOpened) Build(links Links) (string, Content) {
	rows := append(e.Order.details(), Detail{Label: "Reported issue", Value: e.Reason})
	c := Content{
		Greeting: greet(e.UserName),
		Details:  append(rows, Detail{Label: "Due", Value: When(e.Due)}),
		Action:   e.Order.room(links),
		Note:     "The money stays held in escrow until the dispute is resolved.",
	}
	if e.Role == Seller {
		c.Preheader = "The buyer reported a problem. Respond within 24 hours."
		c.Heading = "The buyer opened a dispute"
		c.Paragraphs = []string{"The buyer reported a problem with " + e.Order.itemOr("this order") + ". You have 24 hours to respond in the escrow room with your side, photos or anything else that helps."}
		return "Dispute opened on order " + e.Order.ref(), c
	}
	c.Preheader = "Add photos or a video within 24 hours, then press Submit."
	c.Heading = "Your dispute is open"
	c.Paragraphs = []string{
		"Add photos or a video in the escrow room within 24 hours, then press Submit. If you add nothing, the dispute closes and the seller is paid.",
		"Show the gadget's IMEI first, then the problem. If it never arrived, you don't need photos: press Submit and the seller is asked for proof of delivery.",
	}
	return "Your dispute on order " + e.Order.ref() + " is open", c
}

// DisputeEvidenceDue reminds the buyer that their evidence window is closing
// and they have added nothing yet.
type DisputeEvidenceDue struct {
	disputes
	UserName string
	Order    Order
	Reason   string
	Due      time.Time
}

func (DisputeEvidenceDue) Name() string { return "dispute_evidence_due" }

func (e DisputeEvidenceDue) Build(links Links) (string, Content) {
	return "Add your evidence on order " + e.Order.ref() + " before " + When(e.Due), Content{
		Preheader: "Add photos or a video before " + When(e.Due) + ".",
		Heading:   "4 hours left to add your evidence",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"You have 4 hours left to add your photos or video, then press Submit. If you add nothing, the dispute closes and the seller is paid.",
		},
		Details: append(e.Order.details(), Detail{Label: "Reported issue", Value: e.Reason}, Detail{Label: "Due", Value: When(e.Due)}),
		Action:  e.Order.room(links),
		Note:    "The money stays held in escrow until the dispute is resolved.",
	}
}

// DisputeEvidenceRequested asks one side for something specific.
type DisputeEvidenceRequested struct {
	disputes
	UserName string
	Order    Order
	Request  string // what the mediator needs, e.g. "A photo of the IMEI label"
	Due      time.Time
}

func (DisputeEvidenceRequested) Name() string { return "dispute_evidence_requested" }

func (e DisputeEvidenceRequested) Build(links Links) (string, Content) {
	return "The mediator needs more evidence", Content{
		Preheader:  "Please add it before " + When(e.Due) + ".",
		Heading:    "We need more evidence",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"The mediator reviewing your dispute needs something more from you before deciding."},
		Quote:      &Quote{From: "The mediator asked for", Text: e.Request},
		Details:    append(e.Order.details(), Detail{Label: "Due", Value: When(e.Due)}),
		Action:     e.Order.room(links),
		Note:       "If nothing arrives in time, the mediator decides with the evidence they have.",
	}
}

// DisputeMediatorAssigned says who is handling the case.
type DisputeMediatorAssigned struct {
	disputes
	UserName string
	Order    Order
	Mediator string
}

func (DisputeMediatorAssigned) Name() string { return "dispute_mediator_assigned" }

func (e DisputeMediatorAssigned) Build(links Links) (string, Content) {
	return "A mediator is reviewing your dispute", Content{
		Preheader:  e.Mediator + " is reviewing the evidence from both sides.",
		Heading:    "A mediator is on your case",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{e.Mediator + ", a Scrowpoint mediator, is reviewing the evidence from both sides. They may ask either of you for more."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}

// DisputeVerdict gives the mediator's decision.
type DisputeVerdict struct {
	disputes
	UserName string
	Order    Order
	Outcome  string // e.g. "Full refund to the buyer after the item is returned"
	Summary  string // the mediator's reasons
	AppealBy time.Time
	// ReturnFirst: a full refund that waits for the item to come back.
	ReturnFirst bool
	// CourierCost is set on the seller's email when the courier cost Scrowpoint
	// paid will be taken from their next payout (money, e.g. "₦3,200").
	CourierCost string
}

func (DisputeVerdict) Name() string { return "dispute_verdict" }

func (e DisputeVerdict) Build(links Links) (string, Content) {
	c := Content{
		Preheader:  e.Outcome,
		Heading:    "The mediator has decided",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"The mediator has reviewed the evidence and made a decision on your dispute."},
		Details:    append(e.Order.details(), Detail{Label: "Decision", Value: e.Outcome}),
		Action:     e.Order.room(links),
	}
	if e.Summary != "" {
		c.Quote = &Quote{From: "The mediator's reasons", Text: e.Summary}
	}
	if e.CourierCost != "" {
		c.Paragraphs = append(c.Paragraphs, e.CourierCost+" for the courier on order "+e.Order.ref()+" will be taken from your next payout, if the refund goes ahead. We had already paid the courier to collect the item. If your next payout is smaller, we take the rest from the ones after it.")
	}
	if !e.AppealBy.IsZero() && e.ReturnFirst {
		c.Paragraphs = append(c.Paragraphs, "The decision is final on "+When(e.AppealBy)+". Until then either side can appeal once from the escrow room, with new evidence. Once it's final, the buyer has 72 hours to send the item back with tracking, and the refund follows once it's back with the seller. The money stays held until then.")
		c.Note = "If you disagree, appeal before " + When(e.AppealBy) + "."
	} else if !e.AppealBy.IsZero() {
		c.Paragraphs = append(c.Paragraphs, "The money moves on "+When(e.AppealBy)+". Until then either side can appeal once from the escrow room, with new evidence; an appeal keeps the money held until it's decided.")
		c.Note = "If you disagree, appeal before " + When(e.AppealBy) + "."
	}
	return "Decision on your dispute for order " + e.Order.ref(), c
}

// DisputeAppealReceived confirms an appeal to the side that made it, or
// tells the other side (ByOtherSide, naming the Appellant: "buyer" or
// "seller").
type DisputeAppealReceived struct {
	disputes
	UserName    string
	Order       Order
	ByOtherSide bool
	Appellant   string
	DecideBy    time.Time
}

func (DisputeAppealReceived) Name() string { return "dispute_appeal_received" }

func (e DisputeAppealReceived) Build(links Links) (string, Content) {
	subject, heading := "We've received your appeal", "We've received your appeal"
	lead := "Someone who didn't make the ruling will review the case again, where possible, with what you added."
	if e.ByOtherSide {
		subject, heading = "The "+e.Appellant+" appealed the decision on order "+e.Order.ref(), "The "+e.Appellant+" appealed the decision"
		lead = "The " + e.Appellant + " disagrees with the mediator's decision. Someone who didn't make the ruling will review the case again, where possible. You can see their reasons in the escrow room."
	}
	paras := []string{lead, "The money stays held until the appeal is decided. That decision is final."}
	if !e.DecideBy.IsZero() {
		paras[1] = "The money stays held until the appeal is decided, which we aim to do by " + When(e.DecideBy) + ". That decision is final."
	}
	return subject, Content{
		Preheader:  "The money stays held until the appeal is decided.",
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}

// DisputeAppealDecided gives the appeal's final decision.
type DisputeAppealDecided struct {
	disputes
	UserName   string
	Order      Order
	Outcome    string
	Summary    string
	Upheld     bool // the ruling stands
	Overturned bool // a new ruling replaced it
	// ReturnFirst: a full refund that waits for the item to come back.
	ReturnFirst bool
}

func (DisputeAppealDecided) Name() string { return "dispute_appeal_decided" }

func (e DisputeAppealDecided) Build(links Links) (string, Content) {
	lead := "The appeal on your dispute has been reviewed. The decision is final, and the money now moves as below."
	if e.Upheld {
		lead = "The appeal on your dispute has been reviewed and the original decision stands. This is final, and the money now moves as decided."
	} else if e.Overturned {
		lead = "The appeal on your dispute has been reviewed and the decision was changed. This is final, and the money now moves as below."
	}
	paragraphs := []string{lead}
	if e.ReturnFirst {
		paragraphs = append(paragraphs, "The buyer now has 72 hours to send the item back with tracking. The refund follows once it's back with the seller; the money stays held until then.")
	}
	c := Content{
		Preheader:  e.Outcome,
		Heading:    "The appeal has been decided",
		Greeting:   greet(e.UserName),
		Paragraphs: paragraphs,
		Details:    append(e.Order.details(), Detail{Label: "Decision", Value: e.Outcome}),
		Action:     e.Order.room(links),
	}
	if e.Summary != "" {
		c.Quote = &Quote{From: "The mediator's reasons", Text: e.Summary}
	}
	return "Appeal decision for order " + e.Order.ref(), c
}

// DisputeSentToMediator tells one side that a mediator will decide: the
// seller contested the claim, or (Missed) didn't respond within 24 hours.
type DisputeSentToMediator struct {
	disputes
	UserName string
	Role     Role
	Order    Order
	Missed   bool
}

func (DisputeSentToMediator) Name() string { return "dispute_sent_to_mediator" }

func (e DisputeSentToMediator) Build(links Links) (string, Content) {
	var lead string
	switch {
	case e.Missed && e.Role == Seller:
		lead = "You didn't respond to the buyer's claim within 24 hours, so a Scrowpoint mediator will decide with the evidence they have."
	case e.Missed:
		lead = "The seller didn't respond within 24 hours, so a Scrowpoint mediator will decide with the evidence they have."
	case e.Role == Seller:
		lead = "You contested the buyer's claim, so a Scrowpoint mediator will review the evidence from both sides and decide."
	default:
		lead = "The seller disagreed with your claim, so a Scrowpoint mediator will review the evidence from both sides and decide."
	}
	return "A mediator will decide the dispute on order " + e.Order.ref(), Content{
		Preheader:  "A Scrowpoint mediator will review the evidence and decide.",
		Heading:    "A mediator will decide",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead, "They may ask you for more in the escrow room. Either of you can still settle with an offer before they decide."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
		Note:       "The money stays held in escrow until the mediator decides.",
	}
}

// DisputeReturnShipped tells the seller the buyer has sent the item back.
type DisputeReturnShipped struct {
	disputes
	UserName string
	Order    Order
	Carrier  string
	Tracking string
	// CheckBy, for a ruling's return, is when the seller's silence counts as
	// "arrived as sent" and the buyer is refunded.
	CheckBy time.Time
}

func (DisputeReturnShipped) Name() string { return "dispute_return_shipped" }

func (e DisputeReturnShipped) Build(links Links) (string, Content) {
	rows := e.Order.details()
	if e.Carrier != "" {
		rows = append(rows, Detail{Label: "Courier", Value: e.Carrier})
	}
	if e.Tracking != "" {
		rows = append(rows, Detail{Label: "Return tracking", Value: e.Tracking})
	}
	paragraphs := []string{"The buyer has sent " + e.Order.itemOr("the item") + " back to you."}
	if !e.CheckBy.IsZero() {
		rows = append(rows, Detail{Label: "Check it by", Value: When(e.CheckBy)})
		paragraphs = append(paragraphs, "Record what you found, or tell us it hasn't arrived, by "+When(e.CheckBy)+". If you don't, it counts as arrived as sent and the buyer is refunded.")
	}
	return "The buyer has sent the item back on order " + e.Order.ref(), Content{
		Preheader:  "When it arrives, check it and confirm in the escrow room.",
		Heading:    "The item is on its way back",
		Greeting:   greet(e.UserName),
		Paragraphs: paragraphs,
		Details:    rows,
		Steps: []string{
			"When it arrives, check the IMEI or serial matches your listing and it's in the condition you sent it.",
			"Record what you found in the escrow room. If it's as you sent it, the buyer is refunded.",
		},
		Action: e.Order.room(links),
		Note:   "If it isn't what you sent, say so and add photos in the escrow room; a mediator will look at it.",
	}
}

// DisputeReturnCheckDue reminds the seller, a day before, that a ruling's
// return must be checked: silence refunds the buyer.
type DisputeReturnCheckDue struct {
	disputes
	UserName string
	Order    Order
	CheckBy  time.Time
}

func (DisputeReturnCheckDue) Name() string { return "dispute_return_check_due" }

func (e DisputeReturnCheckDue) Build(links Links) (string, Content) {
	item := e.Order.itemOr("the item")
	rows := append(e.Order.details(), Detail{Label: "Check it by", Value: When(e.CheckBy)})
	return "Has the item come back? Order " + e.Order.ref(), Content{
		Preheader: "Confirm it by " + When(e.CheckBy) + ", or the buyer is refunded.",
		Heading:   "Has it come back?",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"Has " + item + " come back? Confirm it, or tell us it hasn't arrived or isn't as sent, by " + When(e.CheckBy) + ".",
			"If you don't, the buyer is refunded.",
		},
		Details: rows,
		Action:  e.Order.room(links),
		Note:    "If it hasn't arrived, say so in the escrow room. The money stays held and a mediator looks at it.",
	}
}

// DisputeReturn tells the buyer a return has started: the seller gives the
// return address first (AddressBy), and the buyer's 72 hours start once it's
// in. ReturnBy is used instead for a return whose 72 hours already run.
type DisputeReturn struct {
	disputes
	UserName     string
	Order        Order
	ReturnBy     time.Time
	Instructions string // courier, address or label details
	// AddressBy is when the seller must give the return address by. Set
	// while the buyer's clock hasn't started.
	AddressBy time.Time
	// Ruled: a mediator's final ruling asked for the item back (not the
	// seller accepting a return).
	Ruled bool
}

func (DisputeReturn) Name() string { return "dispute_return" }

func (e DisputeReturn) Build(links Links) (string, Content) {
	if !e.AddressBy.IsZero() {
		lead := "The seller accepted a return for " + e.Order.itemOr("this order") + "."
		if e.Ruled {
			lead = "The mediator's ruling is final: you get a full refund once " + e.Order.itemOr("the item") + " is back with the seller."
		}
		return "A return has started for order " + e.Order.ref(), Content{
			Preheader: "The seller gives the return address by " + When(e.AddressBy) + ".",
			Heading:   "A return has started",
			Greeting:  greet(e.UserName),
			Paragraphs: []string{
				lead,
				"The seller has until " + When(e.AddressBy) + " to give the return address in the escrow room. We'll email you when it's there. Your 72 hours to send it back start then.",
				"If the seller doesn't give the address in time, you're refunded without sending it back.",
			},
			Details: append(e.Order.details(), Detail{Label: "Address due by", Value: When(e.AddressBy)}),
			Action:  e.Order.room(links),
			Note:    "Keep the item safe, with every accessory, until you send it.",
		}
	}
	lead := "A return was agreed for " + e.Order.itemOr("this order") + ". Send it back within 72 hours, with a tracking number, so your refund can go ahead."
	if e.Ruled {
		lead = "The mediator's ruling is final: you get a full refund once " + e.Order.itemOr("the item") + " is back with the seller. Send it back within 72 hours, with a tracking number. The seller's return address is in the escrow room. If it isn't sent in time, the seller is paid instead."
	}
	c := Content{
		Preheader:  "Send the item back by " + When(e.ReturnBy) + ".",
		Heading:    "Please return the item",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead},
		Details:    append(e.Order.details(), Detail{Label: "Return by", Value: When(e.ReturnBy)}),
		Action:     e.Order.room(links),
		Note:       "Pack it the way it arrived, with every accessory. Add the tracking number in the escrow room.",
	}
	if e.Instructions != "" {
		c.Quote = &Quote{From: "Where to send it", Text: e.Instructions}
	}
	return "Return the item for order " + e.Order.ref(), c
}

// DisputeReturnAddressReady tells the buyer the seller has given the return
// address (or changed it): their 72 hours to send it back run now. The
// address itself is only in the escrow room, never in the email.
type DisputeReturnAddressReady struct {
	disputes
	UserName string
	Order    Order
	ReturnBy time.Time
	// Changed: the seller corrected an address they'd already given.
	Changed bool
}

func (DisputeReturnAddressReady) Name() string { return "dispute_return_address_ready" }

func (e DisputeReturnAddressReady) Build(links Links) (string, Content) {
	lead := "The seller has given the address to send " + e.Order.itemOr("the item") + " back to. You'll find it in the escrow room."
	heading := "The return address is ready"
	if e.Changed {
		lead = "The seller changed the return address for " + e.Order.itemOr("the item") + ". Use the new one in the escrow room."
		heading = "The return address has changed"
	}
	return heading + " for order " + e.Order.ref(), Content{
		Preheader: "Send it back by " + When(e.ReturnBy) + ".",
		Heading:   heading,
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			lead,
			"Send it back with a tracking number by " + When(e.ReturnBy) + ", then add the tracking and a photo of it packed in the escrow room. You're refunded once the seller confirms it came back as sent.",
		},
		Details: append(e.Order.details(), Detail{Label: "Send it by", Value: When(e.ReturnBy)}),
		Action:  e.Order.room(links),
		Note:    "Pack it the way it arrived, with every accessory.",
	}
}

// DisputeReturnAddressDue reminds the seller, a day before, to give the
// return address: if they don't, the buyer is refunded without sending it
// back.
type DisputeReturnAddressDue struct {
	disputes
	UserName string
	Order    Order
	GiveBy   time.Time
}

func (DisputeReturnAddressDue) Name() string { return "dispute_return_address_due" }

func (e DisputeReturnAddressDue) Build(links Links) (string, Content) {
	return "Give the return address for order " + e.Order.ref(), Content{
		Preheader: "Give it by " + When(e.GiveBy) + ", or the buyer is refunded and keeps the gadget.",
		Heading:   "Where should the buyer send it?",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"The buyer is waiting for your address to send " + e.Order.itemOr("the item") + " back. Give it in the escrow room by " + When(e.GiveBy) + ".",
			ReturnAddressConsequence(e.GiveBy),
		},
		Details: append(e.Order.details(), Detail{Label: "Give it by", Value: When(e.GiveBy)}),
		Action:  e.Order.room(links),
		Note:    "You can add a note, for example a park where you'll collect it.",
	}
}

// ReturnAddressConsequence is the line every seller ask for the return
// address carries.
func ReturnAddressConsequence(by time.Time) string {
	return "If we don't get a return address by " + When(by) + ", the buyer is refunded and keeps the gadget."
}

// DisputeReturnAddressExtended tells both sides staff gave the seller more
// time to give the return address. The buyer's 72 hours still start only
// once it's in.
type DisputeReturnAddressExtended struct {
	disputes
	UserName string
	Role     Role
	Order    Order
	GiveBy   time.Time
}

func (DisputeReturnAddressExtended) Name() string { return "dispute_return_address_extended" }

func (e DisputeReturnAddressExtended) Build(links Links) (string, Content) {
	paras := []string{
		"We've given the seller until " + When(e.GiveBy) + " to give the address to send " + e.Order.itemOr("the item") + " back to.",
		"Your 72 hours to send it back start once the address is in the escrow room. We'll email you then. If the seller doesn't give it by " + When(e.GiveBy) + ", you're refunded and keep the gadget.",
	}
	note := "Keep the item safe, with every accessory, until you send it."
	if e.Role == Seller {
		paras = []string{
			"We've given you until " + When(e.GiveBy) + " to give the address for " + e.Order.itemOr("the item") + " to come back to. Give it in the escrow room.",
			ReturnAddressConsequence(e.GiveBy),
		}
		note = "This is the only extension. You can add a note, for example a park where you'll collect it."
	}
	return "More time for the return address on order " + e.Order.ref(), Content{
		Preheader:  "The return address is now due by " + When(e.GiveBy) + ".",
		Heading:    "More time for the return address",
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Details:    append(e.Order.details(), Detail{Label: "Address due by", Value: When(e.GiveBy)}),
		Action:     e.Order.room(links),
		Note:       note,
	}
}

// DisputeReturnAddressMissed tells both sides the seller gave no return
// address within 48 hours, so the buyer is refunded without sending it back.
type DisputeReturnAddressMissed struct {
	disputes
	UserName string
	Role     Role
	Order    Order
}

func (DisputeReturnAddressMissed) Name() string { return "dispute_return_address_missed" }

func (e DisputeReturnAddressMissed) Build(links Links) (string, Content) {
	lead := "The seller didn't give a return address in time, so you're refunded and keep " + e.Order.itemOr("the item") + "."
	note := "The refund goes back the way you paid. It can take a few working days to show."
	if e.Role == Seller {
		lead = "You didn't give a return address in time, so the buyer is refunded and keeps " + e.Order.itemOr("the item") + "."
		note = "If you think this is wrong, reply through the help centre."
	}
	return "Refund without a return on order " + e.Order.ref(), Content{
		Preheader:  "No return address came in time.",
		Heading:    "Refunded without a return",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
		Note:       note,
	}
}
