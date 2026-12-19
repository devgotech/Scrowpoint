package emails

import (
	"strconv"
	"strings"
	"time"

	"core-backend/internal/services"
)

// Order emails follow one escrow from placement to release. Sent from
// orders@mail.scrowpoint.com with replies going to support@. (Planned: the
// order flow doesn't send these yet.)

type orders struct{}

func (orders) Category() services.EmailCategory { return services.EmailOrders }

// OrderPlaced tells the buyer their escrow room is open.
type OrderPlaced struct {
	orders
	BuyerName string
	Order     Order
}

func (OrderPlaced) Name() string { return "order_placed" }

func (e OrderPlaced) Build(links Links) (string, Content) {
	return "Your Scrowpoint order " + e.Order.ref() + " is placed", Content{
		Preheader:  "Your money is only paid to the seller after you've inspected the gadget.",
		Heading:    "Your order is placed",
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{"We've opened an escrow room for " + e.Order.itemOr("your order") + ". When you pay, the money is held by Scrowpoint, not the seller, and it's only released after you've received and inspected the gadget."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}

// OrderCancelled tells the seller an unpaid order was cancelled and their
// listing is on sale again, and tells the buyer when their unpaid order lapsed
// (a buyer who cancels it themselves isn't emailed).
type OrderCancelled struct {
	orders
	UserName string
	Role     Role
	Order    Order
	// Lapsed: nobody paid within 24 hours, so Scrowpoint cancelled it.
	Lapsed bool
}

func (OrderCancelled) Name() string { return "order_cancelled" }

func (e OrderCancelled) Build(links Links) (string, Content) {
	if e.Role == Seller {
		why := "The buyer cancelled order " + e.Order.ref() + " before paying."
		if e.Lapsed {
			why = "The buyer didn't pay for order " + e.Order.ref() + " within 24 hours, so we cancelled it."
		}
		return "Order " + e.Order.ref() + " was cancelled: your listing is back on sale", Content{
			Preheader:  "No payment was made. Buyers can order " + e.Order.itemOr("your gadget") + " again.",
			Heading:    "Your listing is back on sale",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{why + " No money was paid, so there's nothing to ship.", e.Order.itemOr("Your gadget") + " is live on the marketplace again."},
			Details:    e.Order.details(),
			Action:     &Action{Label: "Go to my dashboard", URL: links.URL("/seller/dashboard")},
		}
	}
	return "Your unpaid order " + e.Order.ref() + " was cancelled", Content{
		Preheader:  "We didn't receive a payment within 24 hours. Nothing was charged.",
		Heading:    "Your unpaid order was cancelled",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We didn't receive a payment for " + e.Order.itemOr("your order") + " within 24 hours, so we cancelled the order and let the seller sell it again. Nothing was charged.", "If you still want it and it's available, you can start a new order from the listing."},
		Details:    e.Order.details(),
		Action:     &Action{Label: "Browse the marketplace", URL: links.URL("/marketplace")},
	}
}

// OrderSellerCancelled tells the buyer the seller cancelled their paid order
// before sending it, and that everything they paid is coming back.
type OrderSellerCancelled struct {
	orders
	BuyerName string
	Order     Order
	// Seller is the seller's public name; Reason says why in plain words
	// ("it was sold elsewhere", or the seller's own note).
	Seller string
	Reason string
	Refund string
}

func (OrderSellerCancelled) Name() string { return "order_seller_cancelled" }

func (e OrderSellerCancelled) Build(links Links) (string, Content) {
	seller := e.Seller
	if seller == "" {
		seller = "The seller"
	}
	reason := strings.TrimSpace(e.Reason)
	if reason == "" {
		reason = "they can't complete the order"
	}
	return seller + " cancelled your order " + e.Order.ref(), Content{
		Preheader: "You'll get " + e.Refund + " back, including our fee.",
		Heading:   "The seller cancelled your order",
		Greeting:  greet(e.BuyerName),
		Paragraphs: []string{
			seller + " cancelled your order for " + e.Order.itemOr("your gadget") + ": " + reason + ".",
			"You'll get " + e.Refund + " back, including our fee. It goes back to the card or bank account you paid with. Card refunds can take 5 to 10 working days to show.",
		},
		Details: append([]Detail{{Label: "Refund", Value: e.Refund}}, e.Order.details()...),
		Action:  &Action{Label: "Find another gadget", URL: links.URL("/marketplace")},
		Note:    "You don't need to do anything. If the refund hasn't arrived after 10 working days, reply to this email.",
	}
}

// OrderCancelConfirmed tells the seller their cancel went through: the buyer
// is refunded, what happened to the listing, and their strike count.
type OrderCancelConfirmed struct {
	orders
	SellerName string
	Order      Order
	// Reason is the seller's reason as they chose it ("Sold elsewhere").
	Reason string
	// Strikes is their strikes in the last 90 days, this one included, out
	// of Limit; Paused is set when this one paused their listings.
	Strikes int
	Limit   int
	Paused  bool
	// BackOnSale: the listing is on the marketplace again; otherwise it was
	// taken off sale.
	BackOnSale bool
}

func (OrderCancelConfirmed) Name() string { return "order_cancel_confirmed" }

func (e OrderCancelConfirmed) Build(links Links) (string, Content) {
	limit := e.Limit
	if limit <= 0 {
		limit = 3
	}
	strike := "This is strike " + strconv.Itoa(e.Strikes) + " of " + strconv.Itoa(limit) + " in 90 days."
	listing := e.Order.itemOr("Your listing") + " is off sale. You can put it back on sale from your listings if it becomes available again."
	if e.BackOnSale && e.Paused {
		listing = e.Order.itemOr("Your listing") + " goes back on sale once your listings are unpaused."
	} else if e.BackOnSale {
		listing = e.Order.itemOr("Your listing") + " is back on sale."
	}
	paras := []string{
		"You cancelled order " + e.Order.ref() + " before sending it. The buyer gets everything they paid back, including our fee.",
		listing,
	}
	heading, subject := "Order cancelled", "You cancelled order "+e.Order.ref()
	if e.Paused {
		heading = "Your listings are paused"
		subject = "Order " + e.Order.ref() + " cancelled: your listings are paused"
		paras = append(paras, strike+" That pauses your listings: buyers can't see them and you can't publish new ones until our team has reviewed your account. Reply to this email if you'd like to explain.")
	} else {
		paras = append(paras, strike+" Cancelling counts as a strike, and "+strconv.Itoa(limit)+" strikes in 90 days pauses your listings.")
	}
	rows := e.Order.details()
	if e.Reason != "" {
		rows = append(rows, Detail{Label: "Reason", Value: e.Reason})
	}
	return subject, Content{
		Preheader:  strike,
		Heading:    heading,
		Greeting:   greet(e.SellerName),
		Paragraphs: paras,
		Details:    rows,
		Action:     &Action{Label: "Your listings", URL: links.URL("/seller/listings")},
	}
}

// OrderFundsHeld tells the buyer their payment is safely in escrow.
type OrderFundsHeld struct {
	orders
	BuyerName string
	Order     Order
}

func (OrderFundsHeld) Name() string { return "order_funds_held" }

func (e OrderFundsHeld) Build(links Links) (string, Content) {
	return "Payment received: held in escrow", Content{
		Preheader:  "We're holding your payment until you've inspected the gadget.",
		Heading:    "Your payment is held in escrow",
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{"We've received your payment and we're holding it. The seller has been told to ship, and we'll email you the tracking details when they do."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
		Note:       "The seller is only paid after you confirm delivery and the 48-hour inspection ends without a dispute.",
	}
}

// OrderShipNow tells the seller the buyer has paid and it's time to ship.
type OrderShipNow struct {
	orders
	SellerName string
	Order      Order
	ShipBy     time.Time
	// ShipTo is the buyer's delivery address, when the seller books the
	// courier themselves. Nil for other delivery methods.
	ShipTo *Address
}

// Address is where a parcel goes: the recipient, their phone and the address.
type Address struct {
	Name, Phone, Street, City, State string
}

// nonEmpty is the values that aren't blank, trimmed.
func nonEmpty(values ...string) []string {
	var out []string
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

func (OrderShipNow) Name() string { return "order_ship_now" }

func (e OrderShipNow) Build(links Links) (string, Content) {
	rows := e.Order.details()
	paras := []string{"The buyer has paid and the money is held in escrow for you. Ship the gadget now."}
	if a := e.ShipTo; a != nil {
		rows = append(rows,
			Detail{Label: "Send it to", Value: a.Name},
			Detail{Label: "Phone", Value: a.Phone},
			Detail{Label: "Address", Value: strings.Join(nonEmpty(a.Street, a.City, a.State), ", ")},
		)
		paras = append(paras, "Send it to the buyer's address below. It's also in the escrow room until the order ends. Use it only for this order.")
	}
	if !e.ShipBy.IsZero() {
		rows = append(rows, Detail{Label: "Ship by", Value: When(e.ShipBy)})
		paras = append(paras, "Send it by "+When(e.ShipBy)+". If it isn't sent by then, the buyer can cancel and get everything back, and you get a strike. Need more time? You can ask the buyer once for 2 more days before then.")
	}
	return "Payment is held: ship order " + e.Order.ref(), Content{
		Preheader:  "The buyer's payment is in escrow. Ship now to get paid.",
		Heading:    "Payment is held. Time to ship.",
		Greeting:   greet(e.SellerName),
		Paragraphs: paras,
		Details:    rows,
		Steps: []string{
			"Pack the gadget with everything in the listing: charger, box, accessories.",
			"Send it with a courier that gives you a tracking number.",
			"Add the courier and tracking number in the escrow room.",
		},
		Action: e.Order.room(links),
		Note:   "You're paid after the buyer confirms delivery and the 48-hour inspection ends without a dispute.",
	}
}

// OrderShipped gives the buyer the tracking details.
type OrderShipped struct {
	orders
	BuyerName string
	Order     Order
	Courier   string
	Tracking  string
	// IMEILast4 is the last 4 digits of the IMEI or serial the seller
	// recorded when packing the device ("" when none was recorded).
	IMEILast4 string
	// Park delivery: where to collect it and who is carrying it. Empty for
	// a courier.
	DepartPark, ArrivalPark, DriverName, DriverPhone string
	// InPerson is set when the seller handed it over in person.
	InPerson bool
}

func (OrderShipped) Name() string { return "order_shipped" }

func (e OrderShipped) Build(links Links) (string, Content) {
	rows := e.Order.details()
	confirm := "When it arrives, confirm delivery in the escrow room. That starts your 48-hour inspection."
	subject, heading, preheader := "Your order "+e.Order.ref()+" has shipped", "Your gadget is on its way", "Tracking: "+e.Tracking+" with "+e.Courier+"."
	paragraph := "The seller has shipped " + e.Order.itemOr("your order") + ". Your payment stays in escrow."
	switch {
	case e.ArrivalPark != "":
		rows = append(rows, Detail{Label: "From", Value: e.DepartPark}, Detail{Label: "Collect at", Value: e.ArrivalPark},
			Detail{Label: "Driver", Value: e.DriverName}, Detail{Label: "Driver's phone", Value: e.DriverPhone})
		if e.Tracking != "" {
			rows = append(rows, Detail{Label: "Waybill", Value: e.Tracking})
		}
		confirm = "When you collect it, tap \"I've collected it\" in the escrow room. That starts your 48-hour inspection."
		preheader = "Collect it at " + e.ArrivalPark + ". Driver: " + e.DriverName + "."
		paragraph = "The seller has sent " + e.Order.itemOr("your order") + " through a park. Your payment stays in escrow until you've collected and checked it."
	case e.InPerson:
		subject, heading, preheader = "The seller says they've handed over order "+e.Order.ref(), "Did you get your gadget?", "Confirm in the escrow room once you have it."
		paragraph = "The seller says they've handed " + e.Order.itemOr("your order") + " to you in person. Your payment stays in escrow."
		confirm = "If you have it, confirm in the escrow room. That starts your 48-hour inspection. If you don't, report it there."
	default:
		rows = append(rows, Detail{Label: "Courier", Value: e.Courier}, Detail{Label: "Tracking", Value: e.Tracking})
	}
	after := []string{confirm}
	if e.IMEILast4 != "" {
		rows = append(rows, Detail{Label: "IMEI or serial ends", Value: e.IMEILast4})
		after = append([]string{"The seller photographed the device as they packed it. When you get it, dial *#06# (or check the label) and make sure the IMEI or serial ends in " + e.IMEILast4 + "."}, after...)
	}
	return subject, Content{
		Preheader:  preheader,
		Heading:    heading,
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{paragraph},
		Details:    rows,
		Action:     e.Order.room(links),
		After:      after,
	}
}

// OrderDelivered starts the buyer's 48-hour inspection.
type OrderDelivered struct {
	orders
	BuyerName      string
	Order          Order
	InspectionEnds time.Time
}

func (OrderDelivered) Name() string { return "order_delivered" }

func (e OrderDelivered) Build(links Links) (string, Content) {
	return "Your 48-hour inspection has started", Content{
		Preheader:  "Check the gadget against the listing before " + When(e.InspectionEnds) + ".",
		Heading:    "Your inspection has started",
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{"You confirmed delivery, so your 48-hour inspection window is open. Check that the gadget matches the listing:"},
		Steps: []string{
			"Condition: screen, body, buttons and cameras.",
			"IMEI or serial number, and that it isn't locked to someone else's account.",
			"Battery health.",
			"Every accessory the listing promised.",
		},
		Details: append(e.Order.details(), Detail{Label: "Inspection ends", Value: When(e.InspectionEnds)}),
		Action:  e.Order.room(links),
		After:   []string{"Happy with it? Release the funds to the seller. Something wrong? Open a dispute from the escrow room before the window ends; the money stays held while we look into it."},
		Note:    "If the window ends without a dispute, the funds are released to the seller automatically.",
	}
}

// OrderInspectionEnding reminds the buyer that the window closes soon.
type OrderInspectionEnding struct {
	orders
	BuyerName      string
	Order          Order
	InspectionEnds time.Time
}

func (OrderInspectionEnding) Name() string { return "order_inspection_ending" }

func (e OrderInspectionEnding) Build(links Links) (string, Content) {
	return "12 hours left to inspect order " + e.Order.ref(), Content{
		Preheader:  "Your inspection window ends at " + When(e.InspectionEnds) + ".",
		Heading:    "12 hours left to inspect",
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{"Your inspection window for " + e.Order.itemOr("your order") + " ends soon. After that, the funds are released to the seller automatically."},
		Details:    append(e.Order.details(), Detail{Label: "Inspection ends", Value: When(e.InspectionEnds)}),
		Action:     e.Order.room(links),
		Note:       "If something is wrong, open a dispute from the escrow room before the window ends.",
	}
}

// OrderFundsReleased tells the seller the money is theirs.
type OrderFundsReleased struct {
	orders
	SellerName string
	Order      Order
	// ItemPrice and DeliveryFee break the amount down when the buyer paid a
	// delivery fee that goes to the seller. Both optional.
	ItemPrice   string
	DeliveryFee string
	// CourierPaid is what the buyer paid for the courier Scrowpoint booked. It
	// paid for the courier, so it isn't part of the seller's amount. Optional.
	CourierPaid string
}

func (OrderFundsReleased) Name() string { return "order_funds_released" }

func (e OrderFundsReleased) Build(links Links) (string, Content) {
	paragraphs := []string{"The money for " + e.Order.itemOr("this order") + " has been released to you. We send it to your payout bank account automatically, and email you when the transfer goes out."}
	if e.CourierPaid != "" {
		paragraphs = append(paragraphs, "The buyer also paid "+e.CourierPaid+" for delivery. That paid for the courier Scrowpoint booked, so it isn't part of your payout.")
	}
	rows := e.Order.details()
	if e.DeliveryFee != "" {
		base := e.Order
		base.Amount = ""
		rows = append(base.details(),
			Detail{Label: "Item price", Value: e.ItemPrice},
			Detail{Label: "Delivery fee", Value: e.DeliveryFee},
			Detail{Label: "Total released", Value: e.Order.Amount})
	}
	return "Funds released for order " + e.Order.ref(), Content{
		Preheader:  e.Order.Amount + " is on its way to your bank account.",
		Heading:    "Your funds are released",
		Greeting:   greet(e.SellerName),
		Paragraphs: paragraphs,
		Details:    rows,
		Action:     &Action{Label: "See my payouts", URL: links.URL("/seller/wallet")},
		Note:       "Payouts go to the bank account in your verified legal name. If you haven't added one yet, add it so we can pay you.",
	}
}

// OrderReceipt is the buyer's receipt once an order completes.
type OrderReceipt struct {
	orders
	BuyerName string
	Order     Order
	Price     string
	// Delivery is the delivery fee paid with the order (optional), with
	// DeliveryLabel saying what it was for.
	Delivery      string
	DeliveryLabel string
	EscrowFee     string // the fee before any discount or credit
	// Discount is the founding or friend discount (e.g. "₦1,500"), with
	// DiscountLabel naming it; Credit is the fee credit used. Both optional.
	Discount      string
	DiscountLabel string
	Credit        string
	PaymentFee    string // optional: Paystack's processing fee, when charged
	Total         string
	PaidAt        time.Time // optional
}

func (OrderReceipt) Name() string { return "order_receipt" }

func (e OrderReceipt) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "Order", Value: e.Order.ref()}}
	if e.Order.Item != "" {
		rows = append(rows, Detail{Label: "Item", Value: e.Order.Item})
	}
	rows = append(rows, Detail{Label: "Price", Value: e.Price})
	if e.Delivery != "" {
		label := e.DeliveryLabel
		if label == "" {
			label = "Delivery"
		}
		rows = append(rows, Detail{Label: label, Value: e.Delivery})
	}
	rows = append(rows, Detail{Label: "Escrow fee", Value: e.EscrowFee})
	if e.Discount != "" {
		label := e.DiscountLabel
		if label == "" {
			label = "Discount"
		}
		rows = append(rows, Detail{Label: label, Value: "−" + e.Discount})
	}
	if e.Credit != "" {
		rows = append(rows, Detail{Label: "Fee credit", Value: "−" + e.Credit})
	}
	if e.PaymentFee != "" {
		rows = append(rows, Detail{Label: "Payment processing (Paystack)", Value: e.PaymentFee})
	}
	rows = append(rows, Detail{Label: "Total paid", Value: e.Total})
	if !e.PaidAt.IsZero() {
		rows = append(rows, Detail{Label: "Paid", Value: When(e.PaidAt)})
	}
	return "Your Scrowpoint receipt for order " + e.Order.ref(), Content{
		Preheader:  "Order complete. Here's your receipt.",
		Heading:    "Your receipt",
		Greeting:   greet(e.BuyerName),
		Paragraphs: []string{"Your order is complete. Thanks for buying with escrow."},
		Details:    rows,
		Action:     e.Order.room(links),
		Note:       "Keep this email for your records.",
	}
}

// OrderMessage tells one side of a trade the other sent a chat message. It's
// sent at most once every 30 minutes per order and person, so a conversation
// doesn't become a stream of emails.
type OrderMessage struct {
	orders
	UserName   string
	SenderName string
	Text       string
	Order      Order
}

func (OrderMessage) Name() string { return "order_message" }

func (e OrderMessage) Build(links Links) (string, Content) {
	sender := strings.TrimSpace(e.SenderName)
	if sender == "" {
		sender = "The other side of your trade"
	}
	text := strings.TrimSpace(e.Text)
	if r := []rune(text); len(r) > 280 {
		text = string(r[:280]) + "…"
	}
	return sender + " sent you a message about order " + e.Order.ref(), Content{
		Preheader:  text,
		Heading:    "New message in your escrow room",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{sender + " wrote about " + e.Order.itemOr("your order") + ":", "“" + text + "”", "Reply in the escrow room. Keeping the conversation there keeps a record that protects you both."},
		Details:    e.Order.details(),
		Action:     e.Order.room(links),
	}
}
