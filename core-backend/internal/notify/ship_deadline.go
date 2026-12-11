package notify

import (
	"strconv"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// Ship-by deadline emails and bell entries (M10 step 3). Every step has
// both; the wording says the same thing in a line or two.

type addEmail func(userID uuid.UUID, build func(name string) emails.Email)

func shipDeadlineEmails(ev services.Event, order *db.Order, buyerView, sellerView emails.Order, buyer, seller uuid.UUID, add addEmail) {
	shipBy := time.Time{}
	if order.ShipBy != nil {
		shipBy = *order.ShipBy
	}
	switch ev.Kind {
	case services.EventOrderShipByDue:
		if shipBy.IsZero() {
			return
		}
		add(seller, func(name string) emails.Email {
			return emails.OrderShipByReminder{SellerName: name, Order: sellerView, ShipBy: shipBy, Hours: int(ev.Amount), CanExtend: order.ShipExtension == nil}
		})
	case services.EventOrderShipExtensionAsked:
		ext := order.ShipExtension
		if ext == nil {
			return
		}
		add(buyer, func(name string) emails.Email {
			return emails.ShipExtensionRequested{BuyerName: name, Order: buyerView, Reason: services.ShipExtensionReasonText(ext.Reason, ext.Note),
				ShipBy: ext.OldShipBy, NewShipBy: ext.NewShipBy, AnswerBy: ext.AnswerBy}
		})
	case services.EventOrderShipExtensionAnswered:
		ext := order.ShipExtension
		if ext == nil {
			return
		}
		add(seller, func(name string) emails.Email {
			return emails.ShipExtensionAnswered{UserName: name, Role: emails.Seller, Order: sellerView, Outcome: ext.Status, ShipBy: shipBy}
		})
		// The buyer chose when they answered; they're emailed only when the
		// time was given because they didn't.
		if ext.Status == db.ShipExtensionAutoGranted {
			add(buyer, func(name string) emails.Email {
				return emails.ShipExtensionAnswered{UserName: name, Role: emails.Buyer, Order: buyerView, Outcome: ext.Status, ShipBy: shipBy}
			})
		}
	case services.EventOrderShipCancelStarted:
		c := order.ShipCancel
		if c == nil {
			return
		}
		refund := Money(order.TotalAmount, order.Currency)
		add(seller, func(name string) emails.Email {
			return emails.ShipCancelStarted{UserName: name, Role: emails.Seller, Order: sellerView, Automatic: c.Automatic, CancelledAt: c.StartedAt, ObjectBy: c.ObjectBy}
		})
		add(buyer, func(name string) emails.Email {
			return emails.ShipCancelStarted{UserName: name, Role: emails.Buyer, Order: buyerView, Automatic: c.Automatic, CancelledAt: c.StartedAt, ObjectBy: c.ObjectBy, Refund: refund}
		})
	case services.EventOrderShipCancelObjected:
		c := order.ShipCancel
		if c == nil || c.Objection == nil {
			return
		}
		obj := c.Objection
		add(buyer, func(name string) emails.Email {
			return emails.ShipCancelObjected{BuyerName: name, Order: buyerView, ShippedOn: obj.CourierDate, Courier: obj.Carrier, Tracking: obj.TrackingNumber}
		})
	case services.EventOrderShipCancelKept:
		if order.InspectionExpiresAt == nil {
			return
		}
		ends := *order.InspectionExpiresAt
		add(seller, func(name string) emails.Email {
			return emails.ShipCancelKept{SellerName: name, Order: sellerView, InspectionEnds: ends}
		})
		add(buyer, func(name string) emails.Email {
			return emails.OrderDelivered{BuyerName: name, Order: buyerView, InspectionEnds: ends}
		})
	case services.EventOrderShipCancelRefunded:
		refund := Money(order.BuyerRefundAmount, order.Currency)
		add(buyer, func(name string) emails.Email {
			return emails.ShipCancelRefunded{UserName: name, Role: emails.Buyer, Order: buyerView, Refund: refund}
		})
		add(seller, func(name string) emails.Email {
			return emails.ShipCancelRefunded{UserName: name, Role: emails.Seller, Order: sellerView, Refund: refund,
				Strikes: ev.Strikes, Limit: services.StrikesToPause, Paused: ev.ListingsPaused}
		})
	}
}

func shipDeadlineNotices(ev services.Event, order *db.Order, item, room string, buyer, seller uuid.UUID, add addNotice) {
	shipBy := ""
	if order.ShipBy != nil {
		shipBy = emails.When(*order.ShipBy)
	}
	switch ev.Kind {
	case services.EventOrderShipByDue:
		add(seller, strconv.Itoa(int(ev.Amount))+" hours left to send it",
			"Send "+item+" by "+shipBy+" and add the tracking in the escrow room. If it isn't sent by then, the buyer can cancel and you get a strike.", room)
	case services.EventOrderShipExtensionAsked:
		ext := order.ShipExtension
		if ext == nil {
			return
		}
		add(buyer, "The seller asked for 2 more days",
			"The seller of "+item+" asked for 2 more days: "+services.ShipExtensionReasonText(ext.Reason, ext.Note)+". Accept or decline by "+
				emails.When(ext.AnswerBy)+"; with no answer, the time is given.", room)
		add(seller, "You asked for 2 more days",
			"We've asked the buyer. They have until "+emails.When(ext.AnswerBy)+" to answer; with no answer, the time is given.", room)
	case services.EventOrderShipExtensionAnswered:
		ext := order.ShipExtension
		if ext == nil {
			return
		}
		switch ext.Status {
		case db.ShipExtensionAccepted:
			add(seller, "The buyer gave you 2 more days", "Send "+item+" by "+shipBy+". There's no more time after this.", room)
			add(buyer, "You gave the seller 2 more days", "They now have until "+shipBy+" to send "+item+".", room)
		case db.ShipExtensionDeclined:
			add(seller, "The buyer said no to more time", "Send "+item+" by "+shipBy+", or the buyer can cancel and you get a strike.", room)
			add(buyer, "You said no to more time", "The seller still has until "+shipBy+". After that you can cancel and get everything back.", room)
		case db.ShipExtensionAutoGranted:
			add(seller, "You have 2 more days", "The buyer didn't answer within 12 hours. Send "+item+" by "+shipBy+".", room)
			add(buyer, "The seller has 2 more days", "You didn't answer within 12 hours, so the seller has until "+shipBy+" to send "+item+".", room)
		}
	case services.EventOrderShipCancelStarted:
		c := order.ShipCancel
		if c == nil {
			return
		}
		add(seller, "Order cancelled: shipping time ran out",
			"If you already sent "+item+", show proof within 24 hours (by "+emails.When(c.ObjectBy)+"). If you haven't, don't send it. After 24 hours the buyer is refunded and you get a strike.", room)
		title := "Your order is cancelled"
		if c.Automatic {
			title = "We cancelled your order"
		}
		add(buyer, title,
			"The seller didn't send "+item+" in time. You'll get "+Money(order.TotalAmount, order.Currency)+" back, including our fee, on "+
				emails.When(c.ObjectBy)+", unless the seller shows proof they sent it before the cancel.", room)
	case services.EventOrderShipCancelObjected:
		c := order.ShipCancel
		if c == nil || c.Objection == nil {
			return
		}
		add(buyer, "The seller says it's on its way",
			"The seller showed a waybill dated "+emails.When(c.Objection.CourierDate)+", before the cancel, so the order is on its way again. If the proof looks wrong, tap \"This isn't right\".", room)
		add(seller, "Your proof was accepted",
			"The cancel is off and there's no strike. The order is on its way; you're paid after the buyer's 48-hour inspection.", room)
	case services.EventOrderShipCancelKept:
		ends := ""
		if order.InspectionExpiresAt != nil {
			ends = emails.When(*order.InspectionExpiresAt)
		}
		add(seller, "The buyer is keeping the order",
			"The buyer got "+item+" after the cancel and kept the order, so the cancel is off and there's no strike. Their inspection ends "+ends+".", room)
		add(buyer, "Check your gadget",
			"You kept the order. You have until "+ends+" to check "+item+". Release the payment, or report a problem in the escrow room.", room)
	case services.EventOrderShipCancelRefunded:
		add(buyer, "Your refund is on its way",
			"The seller didn't show proof they sent "+item+". You'll get "+Money(order.BuyerRefundAmount, order.Currency)+" back, including our fee, in 5 to 10 working days.", room)
		strikes := "This is strike " + strconv.Itoa(ev.Strikes) + " of " + strconv.Itoa(services.StrikesToPause) + " in 90 days."
		if ev.ListingsPaused {
			add(seller, "Your listings are paused",
				"The order for "+item+" wasn't sent in time and the buyer was refunded. "+strikes+" Buyers can't see your listings until our team has reviewed your account.", "/seller/listings")
		} else {
			add(seller, "The buyer was refunded",
				"The order for "+item+" wasn't sent in time and the buyer was refunded. "+strikes+" The listing is off sale.", room)
		}
	}
}
