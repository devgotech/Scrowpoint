package notify

import (
	"strconv"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// inAppNotice is one entry on someone's notifications page.
type inAppNotice struct {
	to             uuid.UUID
	title, message string
	link           string // a page on the website
}

// inAppNotices decides who sees what on their notifications page. It says
// the same as the emails, in a line or two.
func inAppNotices(ev services.Event) []inAppNotice {
	var out []inAppNotice
	var add addNotice = func(to uuid.UUID, title, message, link string) {
		if to != uuid.Nil {
			out = append(out, inAppNotice{to: to, title: title, message: message, link: link})
		}
	}

	if notice, ok := identityNotices[ev.Kind]; ok {
		message := notice[1]
		if ev.Reason != "" && (ev.Kind == services.EventIdentityRejected || ev.Kind == services.EventIdentityReverify) {
			message += " Reason: " + ev.Reason
		}
		add(ev.UserID, notice[0], message, "/verify-identity")
		return out
	}

	switch ev.Kind {
	case services.EventReferralRewarded:
		friend := ev.FriendName
		if friend == "" {
			friend = "A friend you invited"
		}
		add(ev.UserID, "You earned "+Money(ev.Amount, "NGN")+" fee credit",
			friend+" finished their first purchase. The credit comes off your next escrow fee.", "/settings/profile")
		return out
	case services.EventPayoutSent, services.EventPayoutHeld, services.EventPayoutFailed:
		payoutNotices(ev, add)
		return out
	case services.EventPayoutAccountHeld, services.EventPayoutAccountApproved, services.EventPayoutAccountRejected,
		services.EventPayoutAccountAdded, services.EventPayoutAccountRemoved, services.EventPayoutAccountDefault:
		payoutAccountNotices(ev, add)
		return out
	case services.EventReturnCostApproved, services.EventReturnCostDeclined, services.EventReturnCostCharged:
		returnCostNotices(ev, add)
		return out
	case services.EventCourierCostCharged:
		if c := ev.CourierRecharge; c != nil {
			add(ev.UserID, "The courier cost comes out of your next payout",
				withReason(Money(c.Amount, c.Currency)+" for the courier on order "+services.OrderNumber(c.OrderID)+" will be taken from your next payout.", ev.Reason), "/seller/wallet")
		}
		return out
	case services.EventAccountSuspended:
		add(ev.UserID, "Your account is suspended", withReason("You can't buy or sell until it's reinstated.", ev.Reason), "/notifications")
		return out
	case services.EventAccountReinstated:
		add(ev.UserID, "Your account is back", "Your account has been reinstated. You can buy and sell again.", "/notifications")
		return out
	case services.EventSellerStrikeRemoved:
		strikes := strconv.Itoa(ev.Strikes) + " of " + strconv.Itoa(services.StrikesToPause) + " strikes in 90 days"
		if ev.Unpaused {
			add(ev.UserID, "Your listings are live again", "Our team removed a strike and your listings are back on the marketplace. You have "+strikes+".", "/seller/listings")
		} else {
			add(ev.UserID, "A strike was removed", "Our team removed one of your strikes. You have "+strikes+".", "/seller/listings")
		}
		return out
	case services.EventReportReviewed:
		add(ev.UserID, "We've reviewed your report", "Thanks for telling us. Our team has looked into it.", "/notifications")
		return out
	case services.EventDisputeUnassigned:
		if ev.Order != nil && (ev.UserID == ev.Order.BuyerID || ev.UserID == ev.SellerID()) {
			return out
		}
		item := ""
		if ev.Order != nil {
			item = itemName(ev.Order)
		}
		title := "A dispute is waiting for someone to take it"
		if item != "" {
			title = "A dispute about " + item + " is waiting for someone to take it"
		}
		add(ev.UserID, title, UnassignedWhy(ev), "/admin/disputes")
		return out
	case services.EventStaffRoleChanged:
		role := strings.ReplaceAll(ev.Reason, "_", " ")
		add(ev.UserID, "Your role is now "+role, "An admin changed your staff role. Open cases your new role can't hold went back to the queue.", "/admin")
		return out
	case services.EventListingTakenDown:
		item := ev.Item
		if item == "" {
			item = "One of your listings"
		}
		add(ev.UserID, "We took down a listing", withReason(item+" was removed from the marketplace after a report.", ev.Reason), "/seller/listings")
		return out
	}

	order := ev.Order
	if order == nil {
		return out
	}
	room := "/escrow/" + order.ID.String()
	item := itemName(order)
	if item == "" {
		item = "your order"
	}
	buyer, seller := order.BuyerID, ev.SellerID()

	switch ev.Kind {
	case services.EventOrderMessage:
		sender := ev.SenderName
		if sender == "" {
			sender = "The other side of your trade"
		}
		message := ev.Text
		if r := []rune(message); len(r) > 140 {
			message = string(r[:140]) + "…"
		}
		add(ev.UserID, "New message from "+sender, message, room)
	case services.EventOrderFunded:
		add(buyer, "Your payment is held in escrow",
			"We're holding your payment for "+item+" until you've checked it. The seller has been told to send it.", room)
		sellerMsg := "The buyer paid for " + item + " and the money is held in escrow. Send it and add the tracking in the escrow room."
		if ev.ShipTo != nil {
			// The address itself stays out of the notice: notices are kept
			// after the order ends, the address isn't.
			sellerMsg = "The buyer paid for " + item + " and the money is held in escrow. Their delivery address is in the escrow room. Send it and add the tracking there."
		}
		add(seller, "Payment held. Time to ship.", sellerMsg, room)
	case services.EventOrderShipped:
		message := "The seller has sent " + item + "."
		if order.FulfillmentMethod == db.FulfillmentLocalHandoff {
			message = "The seller is ready to hand over " + item + " in person."
		} else if order.TrackingNumber != "" {
			courier := order.TrackingCarrier
			if courier == "" {
				courier = "a courier"
			}
			message = "The seller sent " + item + " with " + courier + ". Tracking " + order.TrackingNumber + "."
		}
		add(buyer, "Your gadget is on its way", message+" Check it when it arrives before you release the payment.", room)
	case services.EventOrderDelivered:
		if order.InspectionExpiresAt != nil {
			add(buyer, "Check your gadget",
				"You have until "+emails.When(*order.InspectionExpiresAt)+" to check "+item+". Release the payment, or report a problem in the escrow room.", room)
		}
	case services.EventOrderInspectionEnding:
		if order.InspectionExpiresAt != nil {
			add(buyer, "12 hours left to check your gadget",
				"Your time to check "+item+" ends "+emails.When(*order.InspectionExpiresAt)+". After that, the payment goes to the seller automatically.", room)
		}
	case services.EventOrderReleased:
		sellerMsg := "The payment for " + item + " is released to you. We send it to your payout bank account automatically."
		buyerMsg := "Rate the seller of " + item + " to help other buyers. You can leave a review in the escrow room for 60 days."
		if ev.Automatic {
			sellerMsg = "The buyer's time to check " + item + " ended with no problem reported, so the payment is released to you. We send it to your payout bank account automatically."
			buyerMsg = "Your time to check " + item + " ended, so the payment went to the seller. " + buyerMsg
		}
		add(seller, "Your funds are released", sellerMsg, "/seller/wallet")
		add(buyer, "How did the trade go?", buyerMsg, room)
	case services.EventReviewPosted:
		stars := int(ev.Amount)
		title := "New review: " + strings.Repeat("★", stars) + strings.Repeat("☆", 5-stars)
		message := "The buyer of " + item + " rated you " + strconv.Itoa(stars) + " out of 5."
		if ev.Text != "" {
			text := ev.Text
			if r := []rune(text); len(r) > 140 {
				text = string(r[:140]) + "…"
			}
			message += " \"" + text + "\""
		}
		add(seller, title, message+" You can answer it once, publicly, in the escrow room.", room)
	case services.EventOrderShipByDue, services.EventOrderShipExtensionAsked, services.EventOrderShipExtensionAnswered,
		services.EventOrderShipCancelStarted, services.EventOrderShipCancelObjected, services.EventOrderShipCancelKept,
		services.EventOrderShipCancelRefunded:
		shipDeadlineNotices(ev, order, item, room, buyer, seller, add)
	case services.EventOrderCourierBooked, services.EventOrderCourierBookingFailed, services.EventOrderCourierUpdate:
		courierNotices(ev, order, item, room, buyer, seller, add)
	case services.EventOrderSellerCancelled:
		who := ev.SellerName
		if who == "" {
			who = "The seller"
		}
		add(buyer, who+" cancelled your order",
			who+" cancelled your order for "+item+": "+services.SellerCancelReasonText(ev.Reason, ev.Text)+". You'll get "+
				Money(order.BuyerRefundAmount, order.Currency)+" back, including our fee, in 5 to 10 working days.", room)
		strikes := "This is strike " + strconv.Itoa(ev.Strikes) + " of " + strconv.Itoa(services.StrikesToPause) + " in 90 days."
		if ev.ListingsPaused {
			add(seller, "Your listings are paused",
				"You cancelled the order for "+item+" and the buyer is being refunded. "+strikes+" Buyers can't see your listings until our team has reviewed your account.", "/seller/listings")
		} else {
			add(seller, "You cancelled an order",
				"You cancelled the order for "+item+" and the buyer is being refunded. "+strikes, room)
		}
	case services.EventCancelRequested, services.EventCancelRequestAnswered, services.EventOrderMutualCancelled:
		mutualCancelNotices(ev, add, buyer, seller, item, room)
	case services.EventOrderRefunded:
		refund := order.BuyerRefundAmount
		if refund == 0 {
			refund = order.EscrowHeld()
		}
		add(buyer, "Your refund is on its way",
			Money(refund, order.Currency)+" for "+item+" is on its way back to you.", room)
	case services.EventOrderCancelled:
		if order.CancelReason == db.CancelReasonExpired {
			add(seller, "An unpaid order was cancelled",
				"The buyer didn't pay for "+item+" within 24 hours, so the order was cancelled. Your listing is back on sale.", "/seller/listings")
			add(buyer, "Your unpaid order was cancelled",
				"We didn't receive a payment for "+item+" within 24 hours, so the order was cancelled. Nothing was charged.", room)
		} else {
			add(seller, "An order was cancelled",
				"The buyer cancelled their order for "+item+" before paying. Your listing is back on sale.", "/seller/listings")
		}
	case services.EventDisputeOpened:
		message := "Reported issue: " + ev.Reason + ". Respond in the escrow room"
		if ev.ExpiresAt != nil {
			message += " by " + emails.When(*ev.ExpiresAt)
		}
		add(ev.UserID, "The buyer opened a dispute", message+", or a mediator decides without your side.", room)
	case services.EventDisputeStarted:
		if ev.UserID != buyer || buyer == uuid.Nil {
			break
		}
		by := ""
		if ev.ExpiresAt != nil {
			by = " by " + emails.When(*ev.ExpiresAt)
		}
		if ev.Text == services.IssueNotReceived {
			add(buyer, "Your dispute is open", "No photos needed. Press Submit"+by+" to send it to the seller.", room)
		} else {
			add(buyer, "Your dispute is open", "Add your photos or video"+by+", then press Submit. If you add nothing, the dispute closes and the seller is paid.", room)
		}
	case services.EventDisputeEvidenceDue:
		if ev.UserID != buyer || buyer == uuid.Nil {
			break
		}
		add(buyer, "4 hours left to add your evidence", "Add your photos or video for "+item+", or the dispute closes and the seller is paid.", room)
	case services.EventDisputeEvidenceRequested:
		if (ev.UserID != buyer && ev.UserID != seller) || ev.UserID == uuid.Nil {
			break
		}
		message := "The mediator asked for: " + ev.Text + ". Add it in the escrow room"
		if ev.ExpiresAt != nil {
			message += " by " + emails.When(*ev.ExpiresAt)
		}
		add(ev.UserID, "The mediator needs more evidence", message+", or they decide with what they have.", room)
	case services.EventDisputeRuled, services.EventDisputeAppealed, services.EventDisputeAppealDecided:
		if ev.UserID != buyer && ev.UserID != seller {
			break
		}
		outcome := RulingSummary(ev.Item, ev.Amount, order.Currency, ev.UserID == buyer)
		if ev.ReturnFirst {
			outcome = ReturnFirstSummary(ev.UserID == buyer)
		}
		switch ev.Kind {
		case services.EventDisputeRuled:
			message := outcome + "."
			if ev.ExpiresAt != nil && ev.ReturnFirst {
				message += " It's final on " + emails.When(*ev.ExpiresAt) + " unless either side appeals; then the buyer has 72 hours to send the item back."
			} else if ev.ExpiresAt != nil {
				message += " The money moves on " + emails.When(*ev.ExpiresAt) + " unless either side appeals."
			}
			if ev.CourierCost > 0 && ev.UserID == seller {
				message += " " + Money(ev.CourierCost, order.Currency) + " for the courier on order " + services.OrderNumber(order.ID) + " will be taken from your next payout."
			}
			add(ev.UserID, "The mediator has decided", message, room)
		case services.EventDisputeAppealed:
			if (ev.Reason == "buyer") == (ev.UserID == buyer) {
				add(ev.UserID, "We've received your appeal", "The money stays held until it's decided. That decision is final.", room)
			} else {
				add(ev.UserID, "The "+ev.Reason+" appealed the decision", "The money stays held until the appeal is decided. That decision is final.", room)
			}
		default:
			title := "The appeal has been decided"
			if ev.Reason == string(db.AppealStatusUpheld) {
				title = "The appeal was turned down"
			} else if ev.Reason == string(db.AppealStatusOverturned) {
				title = "The decision was changed on appeal"
			}
			add(ev.UserID, title, outcome+". This is final.", room)
		}
	case services.EventDisputeOfferMade:
		from, _ := services.OfferEventFrom(ev.Reason)
		amount := Money(ev.Amount, order.Currency)
		title, message := "The seller made you an offer", amount+" back if you keep "+item+". Decline it and a mediator decides."
		if from == db.OfferFromMediator {
			title, message = "A mediator suggested a settlement", amount+" back to the buyer, who keeps "+item+". If you both accept, the money is paid out."
		}
		if ev.ExpiresAt != nil {
			message += " Answer by " + emails.When(*ev.ExpiresAt) + "."
		}
		add(ev.UserID, title, message, room)
	case services.EventDisputeOfferAccepted:
		message := "The buyer keeps " + item + " and gets " + Money(ev.Amount, order.Currency) + " back. "
		if ev.UserID == seller {
			message += "The rest is paid out to you."
		} else {
			message += "The refund is on its way."
		}
		add(ev.UserID, "Settled by agreement", message, room)
	case services.EventDisputeOfferDeclined:
		from, status := services.OfferEventFrom(ev.Reason)
		what := "your offer"
		if from == db.OfferFromMediator {
			what = "the mediator's suggestion"
		}
		lead := "The other side declined " + what
		if status == db.OfferExpired {
			lead = "Nobody settled " + what + " within 48 hours"
		}
		add(ev.UserID, "A mediator will decide", lead+", so a mediator decides. The money stays held until then.", room)
	case services.EventDisputeResponseMissed:
		message := "The seller didn't respond within 24 hours, so a mediator will decide with the evidence they have. The money stays held until then."
		if ev.UserID == seller {
			message = "You didn't respond to the dispute within 24 hours, so a mediator will decide with the evidence they have."
		}
		add(ev.UserID, "A mediator is deciding your dispute", message, room)
	case services.EventDisputeContested:
		message := "The seller disagreed with your claim, so a mediator will review both sides and decide. The money stays held until then."
		if ev.UserID == seller {
			message = "You contested the claim, so a mediator will review both sides and decide."
		}
		add(ev.UserID, "A mediator will decide", message, room)
	case services.EventDisputeReturnAccepted:
		if ev.AddressBy != nil {
			add(ev.UserID, "The seller accepted a return", "The seller gives the return address by "+emails.When(*ev.AddressBy)+
				". Your 72 hours to send "+item+" back start once it's in. If they don't give it, you're refunded without sending it back.", room)
			break
		}
		message := "Send " + item + " back with a tracking number"
		if ev.ExpiresAt != nil {
			message += " by " + emails.When(*ev.ExpiresAt)
		}
		add(ev.UserID, "The seller accepted a return", message+". You're refunded once they confirm it arrived as sent.", room)
	case services.EventDisputeReturnAddressReady:
		if ev.UserID == buyer && buyer != uuid.Nil {
			title := "The return address is ready"
			if ev.Reason == "changed" {
				title = "The return address has changed"
			}
			message := "See it in the escrow room and send " + item + " back with a tracking number"
			if ev.ExpiresAt != nil {
				message += " by " + emails.When(*ev.ExpiresAt)
			}
			add(buyer, title, message+".", room)
		}
	case services.EventDisputeReturnAddressDue:
		if ev.UserID == seller && seller != uuid.Nil && ev.ExpiresAt != nil {
			add(seller, "Give the return address", "The buyer is waiting for your address to send "+item+" back. Give it in the escrow room. "+
				emails.ReturnAddressConsequence(*ev.ExpiresAt), room)
		}
	case services.EventDisputeReturnAddressExtended:
		if ev.ExpiresAt == nil {
			break
		}
		at := emails.When(*ev.ExpiresAt)
		if ev.UserID == seller && seller != uuid.Nil {
			add(seller, "More time for the return address", "We've given you until "+at+" to give the address for "+item+
				" to come back to. "+emails.ReturnAddressConsequence(*ev.ExpiresAt), room)
		} else if ev.UserID == buyer && buyer != uuid.Nil {
			add(buyer, "More time for the return address", "We've given the seller until "+at+
				" to give the return address. Your 72 hours to send "+item+" back start once it's in. If they don't give it by then, you're refunded and keep the gadget.", room)
		}
	case services.EventDisputeReturnAddressMissed:
		if ev.UserID == buyer && buyer != uuid.Nil {
			add(buyer, "Refunded without a return", "The seller didn't give a return address in time, so you're refunded and keep "+item+".", room)
		} else if ev.UserID == seller && seller != uuid.Nil {
			add(seller, "The buyer is refunded", "You didn't give a return address in time, so the buyer is refunded and keeps "+item+".", room)
		}
	case services.EventDisputeReturnShipped:
		message := "The buyer sent " + item + " back"
		if ev.Text != "" {
			message += " (tracking " + ev.Text + ")"
		}
		message += ". Check it when it arrives and record what you found"
		if ev.ExpiresAt != nil {
			message += ", or tell us it hasn't arrived, by " + emails.When(*ev.ExpiresAt) + ". If you don't, the buyer is refunded"
		}
		add(ev.UserID, "The item is on its way back", message+".", room)
	case services.EventDisputeReturnCheckDue:
		if ev.UserID == seller && seller != uuid.Nil && ev.ExpiresAt != nil {
			add(seller, "Has it come back?", "Has "+item+" come back? Confirm it, or tell us it hasn't arrived or isn't as sent, by "+
				emails.When(*ev.ExpiresAt)+". If you don't, the buyer is refunded.", room)
		}
	case services.EventDisputeReturnRequired:
		if ev.AddressBy != nil {
			at := emails.When(*ev.AddressBy)
			if ev.UserID == buyer && buyer != uuid.Nil {
				add(buyer, "The item goes back first", "The ruling is final. The seller gives the return address by "+at+
					". Your 72 hours to send "+item+" back start once it's in, and you're refunded once it's back. If they don't give it, you're refunded without sending it back.", room)
			} else if ev.UserID == seller && seller != uuid.Nil {
				add(seller, "Give the return address", "The ruling is final. Give the address for "+item+" to come back to in the escrow room. "+
					emails.ReturnAddressConsequence(*ev.AddressBy), room)
			}
			break
		}
		by := ""
		if ev.ExpiresAt != nil {
			by = " by " + emails.When(*ev.ExpiresAt)
		}
		if ev.UserID == buyer && buyer != uuid.Nil {
			add(buyer, "Send it back within 72 hours", "The ruling is final. Send "+item+" back to the seller with a tracking number"+by+
				", and add the tracking in the escrow room. The seller's return address is there too. You're refunded once it's back; if you don't send it, the seller is paid.", room)
		} else if ev.UserID == seller && seller != uuid.Nil {
			add(seller, "The buyer is sending it back", "The ruling is final. The buyer has until "+strings.TrimPrefix(by, " by ")+
				" to send "+item+" back. Check it when it arrives; if they don't send it, you're paid.", room)
		}
	}
	return out
}

type addNotice func(to uuid.UUID, title, message, link string)

// heldPayoutLink opens the add-bank form when the reason says to add an
// account ("Add a bank account..."), and the wallet otherwise.
func heldPayoutLink(reason string) string {
	if strings.HasPrefix(reason, "Add ") {
		return "/seller/wallet?add=bank"
	}
	return "/seller/wallet"
}

func payoutNotices(ev services.Event, add addNotice) {
	payout := ev.Payout
	if payout == nil {
		return
	}
	amount := Money(payout.Amount, payout.Currency)
	if payout.Kind == db.PayoutKindReturnCost {
		switch ev.Kind {
		case services.EventPayoutSent:
			add(payout.SellerID, "Your return delivery cost is on its way", amount+" is on its way to your bank account.", "/seller/wallet")
		case services.EventPayoutHeld, services.EventPayoutFailed:
			add(payout.SellerID, "Add a bank account for your return cost", withReason("We're ready to send "+amount+" but can't yet.", ev.Reason), heldPayoutLink(ev.Reason))
		}
		return
	}
	switch ev.Kind {
	case services.EventPayoutSent:
		message := amount + " is on its way to your bank account."
		if ev.Account != nil {
			message = amount + " is on its way to " + accountName(ev.Account) + "."
		}
		add(payout.SellerID, "Your payout is on its way", message, "/seller/wallet")
	case services.EventPayoutHeld:
		add(payout.SellerID, "Your payout is on hold", withReason("We can't send "+amount+" yet.", ev.Reason), heldPayoutLink(ev.Reason))
	case services.EventPayoutFailed:
		add(payout.SellerID, "Your payout didn't go through", withReason("The bank didn't accept "+amount+".", ev.Reason), "/seller/wallet")
	}
}

func payoutAccountNotices(ev services.Event, add addNotice) {
	account := ev.Account
	if account == nil {
		return
	}
	name := accountName(account)
	switch ev.Kind {
	case services.EventPayoutAccountHeld:
		add(account.UserID, "We're checking your payout account", "Payouts to "+name+" wait while we check it.", "/seller/wallet")
	case services.EventPayoutAccountApproved:
		add(account.UserID, "Your payout account is approved", name+" can now receive payouts.", "/seller/wallet")
	case services.EventPayoutAccountRejected:
		add(account.UserID, "We couldn't approve your payout account", withReason("Payouts can't go to "+name+".", ev.Reason), "/seller/wallet")
	case services.EventPayoutAccountAdded, services.EventPayoutAccountRemoved, services.EventPayoutAccountDefault:
		// Security alerts: they link to Settings > Security, not the wallet.
		e := payoutAccountChanged(ev, "")
		message := name + " was added as a payout account."
		title := "Payout account added"
		switch ev.Kind {
		case services.EventPayoutAccountRemoved:
			title, message = "Payout account removed", name+" was removed from your payout accounts."
		case services.EventPayoutAccountDefault:
			title, message = "Default payout account changed", "Payouts now go to "+name+"."
			if ev.Automatic {
				message = "Your default payout account was removed, so payouts now go to " + name + "."
			}
		}
		message += " (" + emails.When(e.At) + ")"
		if e.HoldUntil != nil && ev.Kind != services.EventPayoutAccountRemoved {
			message += " For your safety, payouts to it start at " + emails.When(*e.HoldUntil) + "."
		}
		add(account.UserID, title, message+" Wasn't you? Secure your account.", "/settings/profile#security")
	}
}

func withReason(message, reason string) string {
	if reason == "" {
		return message
	}
	return message + " " + reason
}

func returnCostNotices(ev services.Event, add addNotice) {
	c := ev.ReturnCost
	if c == nil {
		return
	}
	item := ev.Item
	if item == "" {
		item = "your order"
	}
	switch ev.Kind {
	case services.EventReturnCostApproved:
		add(ev.UserID, "Your return delivery cost is approved",
			Money(c.Amount, c.Currency)+" for returning "+item+" is sent to your bank account once it's taken from the seller's next payout.", "/seller/wallet")
	case services.EventReturnCostDeclined:
		add(ev.UserID, "We couldn't approve your return delivery cost", withReason("About the "+Money(c.ClaimedAmount, c.Currency)+" you claimed for "+item+".", ev.Reason), "/escrow/"+c.OrderID.String())
	case services.EventReturnCostCharged:
		add(ev.UserID, "A return delivery cost comes out of your next payout",
			withReason(Money(c.Amount, c.Currency)+" for the buyer's return of "+item+".", ev.Reason), "/seller/wallet")
	}
}
