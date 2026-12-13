package notify

import (
	"time"

	"github.com/google/uuid"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// mutualCancelEmails is who is emailed what for a mutual cancel request.
func mutualCancelEmails(ev services.Event, add func(uuid.UUID, func(string) emails.Email), buyer, seller uuid.UUID,
	buyerView, sellerView emails.Order) []outgoing {
	to := ev.UserID
	if to == uuid.Nil || (to != buyer && to != seller) {
		return nil
	}
	view, isSeller := buyerView, to == seller
	if isSeller {
		view = sellerView
	}
	switch ev.Kind {
	case services.EventCancelRequested:
		role := emails.Buyer
		if isSeller {
			role = emails.Seller
		}
		var by time.Time
		if ev.ExpiresAt != nil {
			by = *ev.ExpiresAt
		}
		add(to, func(name string) emails.Email {
			return emails.OrderCancelRequested{UserName: name, Role: role, Order: view, From: ev.SenderName, Note: ev.Text, AnswerBy: by}
		})
	case services.EventCancelRequestAnswered:
		add(to, func(name string) emails.Email {
			return emails.OrderCancelRequestAnswered{UserName: name, Order: view, Outcome: ev.Reason, Seller: isSeller}
		})
	case services.EventOrderMutualCancelled:
		refund := Money(ev.Order.BuyerRefundAmount, ev.Order.Currency)
		add(to, func(name string) emails.Email {
			return emails.OrderMutualCancelled{UserName: name, Buyer: !isSeller, Order: view, Refund: refund, BackOnSale: ev.ListingBackOnSale}
		})
	}
	return nil
}

// mutualCancelNotices is who sees what in the bell for a mutual cancel request.
func mutualCancelNotices(ev services.Event, add addNotice, buyer, seller uuid.UUID, item, room string) {
	to := ev.UserID
	if to == uuid.Nil || (to != buyer && to != seller) {
		return
	}
	switch ev.Kind {
	case services.EventCancelRequested:
		who := ev.SenderName
		if who == "" {
			who = "The other side"
		}
		message := who + " asked to cancel the order for " + item + " before it's sent."
		if to == seller {
			message += " Accept and the buyer is refunded in full, with no strike for you."
		} else {
			message += " Accept and you're refunded in full, including our fee."
		}
		add(to, "A request to cancel your order", message+" Answer in the escrow room.", room)
	case services.EventCancelRequestAnswered:
		switch ev.Reason {
		case "declined":
			add(to, "Your cancel request was declined", "The other side declined your request to cancel the order for "+item+". It carries on as normal.", room)
		case "withdrawn":
			add(to, "A cancel request was withdrawn", "The other side took back their request to cancel the order for "+item+". It carries on as normal.", room)
		default:
			add(to, "Your cancel request lapsed", "Nobody answered your request to cancel the order for "+item+" in 24 hours. It carries on as normal.", room)
		}
	case services.EventOrderMutualCancelled:
		if to == buyer {
			add(to, "Order cancelled by agreement", "The order for "+item+" is cancelled. You'll get "+Money(ev.Order.BuyerRefundAmount, ev.Order.Currency)+" back, including our fee, in 5 to 10 working days.", room)
		} else {
			add(to, "Order cancelled by agreement", "The order for "+item+" is cancelled and the buyer is refunded. No strike for you.", "/seller/listings")
		}
	}
}
