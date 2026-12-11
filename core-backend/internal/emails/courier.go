package emails

// Courier booked through Scrowpoint (D6): the label is booked once the buyer
// has paid, and the courier's updates are passed on. One template, worded
// for each step and each side.

// Courier steps (CourierUpdate.Step).
const (
	CourierBooked               = "booked"
	CourierBookingFailed        = "booking_failed"
	CourierPickedUp             = "picked_up"
	CourierPickedUpAfterCancel  = "picked_up_after_cancel"
	CourierDelivered            = "delivered"
	CourierDeliveredAfterCancel = "delivered_after_cancel"
	CourierReturned             = "returned"
	CourierPickupFailed         = "pickup_failed"
	CourierDropoffNeeded        = "dropoff_needed"
	CourierCancelled            = "cancelled"
)

// CourierUpdate tells the buyer or the seller what the courier booked
// through Scrowpoint did.
type CourierUpdate struct {
	orders
	UserName string
	Role     Role
	Order    Order
	Step     string
	Courier  string
	Tracking string
	// Retrying: after a failed pickup the courier tries again by itself.
	Retrying bool
}

func (CourierUpdate) Name() string { return "order_courier_update" }

func (e CourierUpdate) Build(links Links) (string, Content) {
	courier := e.Courier
	if courier == "" {
		courier = "The courier"
	}
	item := e.Order.itemOr("the gadget")
	rows := e.Order.details()
	if e.Courier != "" {
		rows = append(rows, Detail{Label: "Courier", Value: e.Courier})
	}
	if e.Tracking != "" {
		rows = append(rows, Detail{Label: "Tracking", Value: e.Tracking})
	}
	room := e.Order.room(links)
	seller := e.Role == Seller
	var subject, heading string
	var paras []string
	switch e.Step {
	case CourierBooked:
		subject, heading = "Courier booked for order "+e.Order.ref(), "Your courier is booked"
		paras = []string{
			courier + " will collect " + item + " from your pickup address. We've paid for the label.",
			"Pack it well, and print the label from the escrow room if you can. When the courier collects it, the order is marked sent for you.",
			"Add a photo of the packed device and the last 4 digits of its IMEI in the escrow room before it goes: it protects you if there's a return.",
		}
	case CourierBookingFailed:
		if seller {
			subject, heading = "We couldn't book the courier for order "+e.Order.ref(), "Please send it yourself"
			paras = []string{
				"We couldn't book the courier for " + item + ". Please send it the usual way, by a courier you choose, before the deadline in the escrow room.",
				"Add the courier and tracking number in the escrow room when you send it. The delivery fee the buyer paid is paid to you with the item price, because you're paying for delivery.",
			}
		} else {
			subject, heading = "The seller will send order "+e.Order.ref()+" themselves", "The seller will send it"
			paras = []string{
				"We couldn't book the courier for " + item + ", so the seller will send it by a courier they choose. Your payment stays held as before.",
				"You'll see the courier and tracking number in your escrow room once it's sent.",
			}
		}
	case CourierPickedUp:
		subject, heading = "The courier collected order "+e.Order.ref(), "The courier has it"
		paras = []string{
			courier + " collected " + item + ". The order is marked sent and the buyer can track it.",
			"You're paid once the buyer has checked it, or 48 hours after it's delivered if they don't report a problem.",
		}
	case CourierPickedUpAfterCancel:
		subject, heading = "The courier collected order "+e.Order.ref()+" after it was cancelled", "Collected after the cancel"
		if seller {
			paras = []string{"The courier collected " + item + " after the order was cancelled for late shipping, so the cancel stands. Our team will contact you about getting it back."}
		} else {
			paras = []string{"The courier collected " + item + " after the order was cancelled. If it reaches you and you want to keep it, tap \"I got it, keep the order\" in your escrow room; otherwise your refund goes ahead."}
		}
	case CourierDelivered:
		subject, heading = "Order "+e.Order.ref()+" was delivered", "Delivered"
		paras = []string{
			courier + " says " + item + " was delivered. The buyer has 48 hours to check it.",
			"You're paid when they accept it, or when the 48 hours end without a problem reported.",
		}
	case CourierDeliveredAfterCancel:
		subject, heading = "Order "+e.Order.ref()+" was delivered after it was cancelled", "Delivered after the cancel"
		paras = []string{"The courier says " + item + " was delivered. If you have it and want to keep it, tap \"I got it, keep the order\" in your escrow room; otherwise your refund goes ahead and our team will arrange its return."}
	case CourierReturned:
		subject, heading = "The courier returned order "+e.Order.ref(), "Returned to the seller"
		if seller {
			paras = []string{courier + " says " + item + " was returned to you. No money has moved. Our team will contact you and the buyer about what happens next."}
		} else {
			paras = []string{courier + " says " + item + " was returned to the seller. Your payment is still held and no money has moved. Our team will contact you about what happens next."}
		}
	case CourierPickupFailed:
		subject, heading = "The courier couldn't collect order "+e.Order.ref(), "Pickup didn't happen"
		if seller {
			if e.Retrying {
				paras = []string{courier + " couldn't collect " + item + ". They'll try again; keep it packed and your phone on."}
			} else {
				paras = []string{courier + " couldn't collect " + item + ". Check the escrow room for what to do, or send it the usual way before the deadline."}
			}
		} else {
			paras = []string{courier + " couldn't collect " + item + " from the seller yet. Your payment stays held; we'll tell you when it's on its way."}
		}
	case CourierDropoffNeeded:
		subject, heading = "Take order "+e.Order.ref()+" to the courier", "No rider is coming"
		paras = []string{"No rider is coming to collect " + item + ". Take it to the courier's drop-off point shown in the escrow room, or send it the usual way before the deadline."}
	case CourierCancelled:
		if seller {
			subject, heading = "The courier cancelled order "+e.Order.ref(), "Please send it yourself"
			paras = []string{"The courier cancelled the booking for " + item + ". Please send it the usual way before the deadline and add the courier and tracking number in the escrow room. The delivery fee is paid to you with the item price."}
		} else {
			subject, heading = "The courier cancelled order "+e.Order.ref(), "The seller will send it"
			paras = []string{"The courier cancelled the booking for " + item + ", so the seller will send it themselves. Your payment stays held."}
		}
	default:
		subject, heading = "Courier update for order "+e.Order.ref(), "Courier update"
		paras = []string{"There's an update on the delivery of " + item + ". See your escrow room."}
	}
	return subject, Content{
		Preheader:  paras[0],
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Details:    rows,
		Action:     room,
	}
}
