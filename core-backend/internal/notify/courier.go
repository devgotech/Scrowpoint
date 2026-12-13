package notify

import (
	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// Courier booked through Scrowpoint (D6): emails and bell entries for the
// booking and for what the courier reports. Staff see problems in the
// courier issues list (GET /api/admin/couriers), not by email.

// courierStep is the email step for ev.
func courierStep(ev services.Event) string {
	switch ev.Kind {
	case services.EventOrderCourierBooked:
		return emails.CourierBooked
	case services.EventOrderCourierBookingFailed:
		return emails.CourierBookingFailed
	}
	return ev.Reason // the CourierUpdate* values match the email steps
}

// courierAudience says who hears about a step: the seller, the buyer, or both.
func courierAudience(step string) (seller, buyer bool) {
	switch step {
	case emails.CourierBooked, emails.CourierPickedUp, emails.CourierDelivered, emails.CourierDropoffNeeded:
		return true, false
	case emails.CourierDeliveredAfterCancel:
		return false, true
	}
	return true, true
}

func courierEmails(ev services.Event, order *db.Order, buyerView, sellerView emails.Order, buyer, seller uuid.UUID, add addEmail) {
	step := courierStep(ev)
	toSeller, toBuyer := courierAudience(step)
	name, tracking := "", ""
	if c := order.Courier; c != nil {
		name, tracking = c.CourierName, c.TrackingNo
	}
	retrying := step == emails.CourierPickupFailed && ev.Text == "wait"
	if toSeller {
		add(seller, func(n string) emails.Email {
			return emails.CourierUpdate{UserName: n, Role: emails.Seller, Order: sellerView, Step: step, Courier: name, Tracking: tracking, Retrying: retrying}
		})
	}
	if toBuyer {
		add(buyer, func(n string) emails.Email {
			return emails.CourierUpdate{UserName: n, Role: emails.Buyer, Order: buyerView, Step: step, Courier: name, Tracking: tracking, Retrying: retrying}
		})
	}
}

func courierNotices(ev services.Event, order *db.Order, item, room string, buyer, seller uuid.UUID, add addNotice) {
	courier := "The courier"
	if c := order.Courier; c != nil && c.CourierName != "" {
		courier = c.CourierName
	}
	switch courierStep(ev) {
	case emails.CourierBooked:
		add(seller, "Courier booked", courier+" will collect "+item+" from your pickup address. Pack it and add the packing photo in the escrow room.", room)
	case emails.CourierBookingFailed:
		add(seller, "Please send it yourself", "We couldn't book the courier for "+item+". Send it the usual way before the deadline and add the tracking in the escrow room.", room)
		add(buyer, "The seller will send it", "We couldn't book the courier for "+item+", so the seller will send it themselves. Your payment stays held.", room)
	case emails.CourierPickedUp:
		add(seller, "The courier has it", courier+" collected "+item+". It's marked sent.", room)
	case emails.CourierPickedUpAfterCancel:
		add(seller, "Collected after the cancel", "The courier collected "+item+" after the order was cancelled. The cancel stands; our team will contact you.", room)
		add(buyer, "Collected after the cancel", "The courier collected "+item+" after the cancel. If it reaches you and you want it, tap \"I got it, keep the order\".", room)
	case emails.CourierDelivered:
		add(seller, "Delivered", courier+" delivered "+item+". The buyer has 48 hours to check it.", room)
	case emails.CourierDeliveredAfterCancel:
		add(buyer, "Delivered after the cancel", "The courier says "+item+" was delivered. To keep it, tap \"I got it, keep the order\"; otherwise your refund goes ahead.", room)
	case emails.CourierReturned:
		add(seller, "Returned to you", courier+" says "+item+" was returned to you. No money has moved; our team will contact you.", room)
		add(buyer, "Returned to the seller", courier+" says "+item+" went back to the seller. Your payment is still held; our team will contact you.", room)
	case emails.CourierPickupFailed:
		add(seller, "Pickup didn't happen", courier+" couldn't collect "+item+". See the escrow room for what to do.", room)
		add(buyer, "Pickup didn't happen", courier+" couldn't collect "+item+" from the seller yet. Your payment stays held.", room)
	case emails.CourierDropoffNeeded:
		add(seller, "Take it to the courier", "No rider is coming for "+item+". Drop it at the courier's hub, or send it the usual way before the deadline.", room)
	case emails.CourierCancelled:
		add(seller, "Please send it yourself", "The courier cancelled the booking for "+item+". Send it the usual way before the deadline.", room)
		add(buyer, "The seller will send it", "The courier cancelled the booking for "+item+", so the seller will send it themselves.", room)
	}
}
