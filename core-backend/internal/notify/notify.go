// Package notify emails customers about their orders, payouts and identity
// checks. The services report events (services.Events); a Notifier turns each
// one into the right templates from internal/emails and sends them in the
// background, so a slow mail provider never holds up a request. Identity
// results also get an in-app notice.
package notify

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// Mailer sends a rendered email (services.SMTPEmailSender).
type Mailer interface {
	Configured() bool
	SendMessage(context.Context, services.EmailMessage) error
}

// UserLookup finds a user by ID (services.AuthService.GetUserByID).
type UserLookup func(context.Context, uuid.UUID) (*db.User, error)

// InApp records an in-app notice (services.NotificationService).
type InApp interface {
	SendNotification(ctx context.Context, userID uuid.UUID, channel db.NotificationChannel, triggerEvent, title, message string, data map[string]interface{}) (*db.Notification, error)
}

// UnreadLister lists a person's unread notices (services.NotificationService).
// If the in-app notifier also has it, a chat message adds a bell entry only
// when that person has no unread one for the same order (see postInApp).
type UnreadLister interface {
	ListNotifications(ctx context.Context, userID uuid.UUID, recentOnly bool) ([]db.Notification, error)
}

// Notifier sends the emails for services events.
type Notifier struct {
	mailer      Mailer
	log         *services.EmailLog
	users       UserLookup
	frontendURL string
	timeout     time.Duration
	wg          sync.WaitGroup
	inApp       InApp
	reviewInbox string

	// chatNoticeMu makes "is there an unread chat notice?" and "add one"
	// one step, so two quick messages add one bell entry, not two.
	chatNoticeMu sync.Mutex

	// chatEmailed: when each person was last emailed about each order's
	// chat, so they get at most one such email every chatEmailEvery.
	chatMu      sync.Mutex
	chatEmailed map[string]time.Time
	now         func() time.Time
}

// chatEmailEvery is how often a person may be emailed about one order's chat.
const chatEmailEvery = 30 * time.Minute

// chatEmailDue reports whether userID may be emailed about orderID's chat
// now, and if so records it.
func (n *Notifier) chatEmailDue(orderID, userID uuid.UUID) bool {
	n.chatMu.Lock()
	defer n.chatMu.Unlock()
	now := time.Now()
	if n.now != nil {
		now = n.now()
	}
	if n.chatEmailed == nil {
		n.chatEmailed = make(map[string]time.Time)
	}
	key := orderID.String() + "/" + userID.String()
	if last, ok := n.chatEmailed[key]; ok && now.Sub(last) < chatEmailEvery {
		return false
	}
	n.chatEmailed[key] = now
	return true
}

// WithInApp also posts identity results as in-app notices.
func (n *Notifier) WithInApp(inApp InApp) *Notifier {
	n.inApp = inApp
	return n
}

// WithReviewInbox emails inbox when an identity check needs a person to
// review it. Empty sends no alert.
func (n *Notifier) WithReviewInbox(inbox string) *Notifier {
	n.reviewInbox = strings.TrimSpace(inbox)
	return n
}

// New returns a notifier. frontendURL is the website (FRONTEND_BASE_URL) the
// emails link to; emailLog may be nil.
func New(mailer Mailer, emailLog *services.EmailLog, users UserLookup, frontendURL string) *Notifier {
	return &Notifier{mailer: mailer, log: emailLog, users: users, frontendURL: frontendURL, timeout: time.Minute}
}

// Handle sends the emails for ev in the background. Pass it to
// services.Events.Listen.
func (n *Notifier) Handle(ev services.Event) {
	n.wg.Add(1)
	go func() {
		defer n.wg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), n.timeout)
		defer cancel()
		n.postInApp(ctx, ev)
		for _, out := range n.emailsFor(ctx, ev) {
			n.send(ctx, out)
		}
	}()
}

// Wait blocks until every email handed to Handle so far has been dealt with.
func (n *Notifier) Wait() { n.wg.Wait() }

type outgoing struct {
	to    *db.User
	email emails.Email
}

// emailsFor decides who is emailed what. A recipient who can't be found is
// skipped.
func (n *Notifier) emailsFor(ctx context.Context, ev services.Event) []outgoing {
	var out []outgoing
	add := func(userID uuid.UUID, build func(name string) emails.Email) {
		if user := n.user(ctx, userID); user != nil {
			out = append(out, outgoing{to: user, email: build(user.Name)})
		}
	}

	if order := ev.Order; order != nil {
		buyerView := orderView(order, order.TotalAmount)
		sellerView := orderView(order, order.SellerAmount())
		buyer, seller := order.BuyerID, ev.SellerID()
		switch ev.Kind {
		// Placing an order sends nothing: the buyer is on their way to pay,
		// and an "order placed" email before payment read as if they had paid.
		// Their first email is OrderFundsHeld, once Paystack confirms payment.
		case services.EventOrderFunded:
			add(buyer, func(name string) emails.Email { return emails.OrderFundsHeld{BuyerName: name, Order: buyerView} })
			add(seller, func(name string) emails.Email {
				e := emails.OrderShipNow{SellerName: name, Order: sellerView}
				if order.ShipBy != nil {
					e.ShipBy = *order.ShipBy
				}
				// The buyer's address goes to the seller only, now that it's paid.
				if a := ev.ShipTo; a != nil {
					e.ShipTo = &emails.Address{Name: a.Name, Phone: a.Phone, Street: a.Street, City: a.City, State: a.State}
				}
				return e
			})
		case services.EventOrderShipByDue, services.EventOrderShipExtensionAsked, services.EventOrderShipExtensionAnswered,
			services.EventOrderShipCancelStarted, services.EventOrderShipCancelObjected, services.EventOrderShipCancelKept,
			services.EventOrderShipCancelRefunded:
			shipDeadlineEmails(ev, order, buyerView, sellerView, buyer, seller, add)
		case services.EventDisputeUnassigned:
			// Staff only (the service never alerts someone on the order).
			if ev.UserID != uuid.Nil && ev.UserID != buyer && ev.UserID != seller {
				add(ev.UserID, func(string) emails.Email {
					return emails.DisputeEscalatedAlert{CaseID: ev.DisputeID.String(), Order: buyerView, Unassigned: true, Why: UnassignedWhy(ev)}
				})
			}
		case services.EventOrderCourierBooked, services.EventOrderCourierBookingFailed, services.EventOrderCourierUpdate:
			courierEmails(ev, order, buyerView, sellerView, buyer, seller, add)
		case services.EventOrderShipped:
			add(buyer, func(name string) emails.Email {
				e := emails.OrderShipped{BuyerName: name, Order: buyerView, Courier: order.TrackingCarrier, Tracking: order.TrackingNumber, IMEILast4: order.ShippedIMEILast4,
					InPerson: order.FulfillmentMethod == db.FulfillmentLocalHandoff}
				if p := order.Park; p != nil {
					e.DepartPark, e.ArrivalPark, e.DriverName, e.DriverPhone = p.DepartPark, p.ArrivalPark, p.DriverName, p.DriverPhone
				}
				return e
			})
		case services.EventOrderDelivered:
			if order.InspectionExpiresAt != nil {
				add(buyer, func(name string) emails.Email {
					return emails.OrderDelivered{BuyerName: name, Order: buyerView, InspectionEnds: *order.InspectionExpiresAt}
				})
			}
		case services.EventOrderInspectionEnding:
			if order.InspectionExpiresAt != nil {
				add(buyer, func(name string) emails.Email {
					return emails.OrderInspectionEnding{BuyerName: name, Order: buyerView, InspectionEnds: *order.InspectionExpiresAt}
				})
			}
		case services.EventOrderReleased:
			add(seller, func(name string) emails.Email { return fundsReleased(name, order, sellerView) })
			// The receipt goes when the sale completed normally, not when a
			// mediator released the money after a dispute.
			if order.EscrowState == db.EscrowStateCompleted {
				add(buyer, func(name string) emails.Email { return receipt(name, order, buyerView) })
			}
		case services.EventOrderMessage:
			if ev.UserID != uuid.Nil && n.chatEmailDue(order.ID, ev.UserID) {
				view := sellerView
				if ev.UserID == buyer {
					view = buyerView
				}
				add(ev.UserID, func(name string) emails.Email {
					return emails.OrderMessage{UserName: name, SenderName: ev.SenderName, Text: ev.Text, Order: view}
				})
			}
		case services.EventOrderCancelled:
			lapsed := order.CancelReason == db.CancelReasonExpired
			add(seller, func(name string) emails.Email {
				return emails.OrderCancelled{UserName: name, Role: emails.Seller, Order: sellerView, Lapsed: lapsed}
			})
			if lapsed {
				add(buyer, func(name string) emails.Email {
					return emails.OrderCancelled{UserName: name, Role: emails.Buyer, Order: buyerView, Lapsed: true}
				})
			}
		case services.EventDisputeOpened:
			if ev.UserID == seller && seller != uuid.Nil && ev.ExpiresAt != nil {
				add(seller, func(name string) emails.Email {
					return emails.DisputeOpened{UserName: name, Role: emails.Seller, Order: sellerView, Reason: ev.Reason, Due: *ev.ExpiresAt}
				})
			}
		case services.EventDisputeStarted:
			if ev.UserID == buyer && buyer != uuid.Nil && ev.ExpiresAt != nil {
				add(buyer, func(name string) emails.Email {
					return emails.DisputeOpened{UserName: name, Role: emails.Buyer, Order: buyerView, Reason: ev.Reason, Due: *ev.ExpiresAt}
				})
			}
		case services.EventDisputeEvidenceDue:
			if ev.UserID == buyer && buyer != uuid.Nil && ev.ExpiresAt != nil {
				add(buyer, func(name string) emails.Email {
					return emails.DisputeEvidenceDue{UserName: name, Order: buyerView, Reason: ev.Reason, Due: *ev.ExpiresAt}
				})
			}
		case services.EventDisputeEvidenceRequested:
			// Only the side asked, and only with a deadline.
			to, view := buyer, buyerView
			if ev.UserID == seller {
				to, view = seller, sellerView
			}
			if to == uuid.Nil || (ev.UserID != buyer && ev.UserID != seller) || ev.ExpiresAt == nil {
				break
			}
			add(to, func(name string) emails.Email {
				return emails.DisputeEvidenceRequested{UserName: name, Order: view, Request: ev.Text, Due: *ev.ExpiresAt}
			})
		case services.EventDisputeContested, services.EventDisputeResponseMissed:
			to, role, view := buyer, emails.Buyer, buyerView
			if ev.UserID == seller {
				to, role, view = seller, emails.Seller, sellerView
			}
			if to == uuid.Nil || (ev.UserID != buyer && ev.UserID != seller) {
				break
			}
			missed := ev.Kind == services.EventDisputeResponseMissed
			add(to, func(name string) emails.Email {
				return emails.DisputeSentToMediator{UserName: name, Role: role, Order: view, Missed: missed}
			})
		case services.EventDisputeReturnAccepted:
			if ev.UserID == buyer && buyer != uuid.Nil && ev.AddressBy != nil {
				by := *ev.AddressBy
				add(buyer, func(name string) emails.Email {
					return emails.DisputeReturn{UserName: name, Order: buyerView, AddressBy: by}
				})
			} else if ev.UserID == buyer && buyer != uuid.Nil && ev.ExpiresAt != nil {
				due := *ev.ExpiresAt
				add(buyer, func(name string) emails.Email {
					return emails.DisputeReturn{UserName: name, Order: buyerView, ReturnBy: due}
				})
			}
		case services.EventDisputeReturnAddressReady:
			if ev.UserID == buyer && buyer != uuid.Nil && ev.ExpiresAt != nil {
				due, changed := *ev.ExpiresAt, ev.Reason == "changed"
				add(buyer, func(name string) emails.Email {
					return emails.DisputeReturnAddressReady{UserName: name, Order: buyerView, ReturnBy: due, Changed: changed}
				})
			}
		case services.EventDisputeReturnAddressDue:
			if ev.UserID == seller && seller != uuid.Nil && ev.ExpiresAt != nil {
				by := *ev.ExpiresAt
				add(seller, func(name string) emails.Email {
					return emails.DisputeReturnAddressDue{UserName: name, Order: sellerView, GiveBy: by}
				})
			}
		case services.EventDisputeReturnAddressExtended:
			to, role, view := buyer, emails.Buyer, buyerView
			if ev.UserID == seller {
				to, role, view = seller, emails.Seller, sellerView
			}
			if to == uuid.Nil || ev.ExpiresAt == nil || (ev.UserID != buyer && ev.UserID != seller) {
				break
			}
			by := *ev.ExpiresAt
			add(to, func(name string) emails.Email {
				return emails.DisputeReturnAddressExtended{UserName: name, Role: role, Order: view, GiveBy: by}
			})
		case services.EventDisputeReturnAddressMissed:
			to, role, view := buyer, emails.Buyer, buyerView
			if ev.UserID == seller {
				to, role, view = seller, emails.Seller, sellerView
			}
			if to == uuid.Nil || (ev.UserID != buyer && ev.UserID != seller) {
				break
			}
			add(to, func(name string) emails.Email {
				return emails.DisputeReturnAddressMissed{UserName: name, Role: role, Order: view}
			})
		case services.EventDisputeReturnShipped:
			if ev.UserID == seller && seller != uuid.Nil {
				var checkBy time.Time
				if ev.ExpiresAt != nil {
					checkBy = *ev.ExpiresAt
				}
				add(seller, func(name string) emails.Email {
					return emails.DisputeReturnShipped{UserName: name, Order: sellerView, Carrier: ev.Item, Tracking: ev.Text, CheckBy: checkBy}
				})
			}
		case services.EventDisputeReturnCheckDue:
			if ev.UserID == seller && seller != uuid.Nil && ev.ExpiresAt != nil {
				due := *ev.ExpiresAt
				add(seller, func(name string) emails.Email {
					return emails.DisputeReturnCheckDue{UserName: name, Order: sellerView, CheckBy: due}
				})
			}
		case services.EventDisputeReturnRequired:
			// The buyer gets the email; the seller is told in the bell.
			if ev.UserID == buyer && buyer != uuid.Nil && ev.AddressBy != nil {
				by := *ev.AddressBy
				add(buyer, func(name string) emails.Email {
					return emails.DisputeReturn{UserName: name, Order: buyerView, AddressBy: by, Ruled: true}
				})
			} else if ev.UserID == buyer && buyer != uuid.Nil && ev.ExpiresAt != nil {
				due := *ev.ExpiresAt
				add(buyer, func(name string) emails.Email {
					return emails.DisputeReturn{UserName: name, Order: buyerView, ReturnBy: due, Ruled: true}
				})
			}
		case services.EventDisputeRuled, services.EventDisputeAppealed, services.EventDisputeAppealDecided:
			to, view, isBuyer := buyer, buyerView, true
			if ev.UserID == seller {
				to, view, isBuyer = seller, sellerView, false
			}
			if to == uuid.Nil || (ev.UserID != buyer && ev.UserID != seller) {
				break
			}
			outcome := RulingSummary(ev.Item, ev.Amount, order.Currency, isBuyer)
			if ev.ReturnFirst {
				outcome = ReturnFirstSummary(isBuyer)
			}
			returnFirst := ev.ReturnFirst
			courierCost := ""
			if ev.CourierCost > 0 && !isBuyer {
				courierCost = Money(ev.CourierCost, order.Currency)
			}
			switch ev.Kind {
			case services.EventDisputeRuled:
				var appealBy time.Time
				if ev.ExpiresAt != nil {
					appealBy = *ev.ExpiresAt
				}
				add(to, func(name string) emails.Email {
					return emails.DisputeVerdict{UserName: name, Order: view, Outcome: outcome, Summary: ev.Text, AppealBy: appealBy, ReturnFirst: returnFirst, CourierCost: courierCost}
				})
			case services.EventDisputeAppealed:
				var decideBy time.Time
				if ev.ExpiresAt != nil {
					decideBy = *ev.ExpiresAt
				}
				appellantIsBuyer := ev.Reason == "buyer"
				add(to, func(name string) emails.Email {
					return emails.DisputeAppealReceived{UserName: name, Order: view, ByOtherSide: appellantIsBuyer != isBuyer, Appellant: ev.Reason, DecideBy: decideBy}
				})
			default:
				add(to, func(name string) emails.Email {
					return emails.DisputeAppealDecided{UserName: name, Order: view, Outcome: outcome, Summary: ev.Text,
						Upheld: ev.Reason == string(db.AppealStatusUpheld), Overturned: ev.Reason == string(db.AppealStatusOverturned), ReturnFirst: returnFirst}
				})
			}
		case services.EventDisputeOfferMade, services.EventDisputeOfferAccepted, services.EventDisputeOfferDeclined:
			from, status := services.OfferEventFrom(ev.Reason)
			to, role, view := buyer, emails.Buyer, buyerView
			if ev.UserID == seller {
				to, role, view = seller, emails.Seller, sellerView
			}
			if to == uuid.Nil || (ev.UserID != buyer && ev.UserID != seller) {
				break
			}
			amount, fromMediator := Money(ev.Amount, order.Currency), from == db.OfferFromMediator
			if ev.Kind == services.EventDisputeOfferMade {
				if ev.ExpiresAt != nil {
					due := *ev.ExpiresAt
					add(to, func(name string) emails.Email {
						return emails.DisputeOfferMade{UserName: name, Role: role, Order: view, Amount: amount, Note: ev.Text, FromMediator: fromMediator, Due: due}
					})
				}
				break
			}
			add(to, func(name string) emails.Email {
				return emails.DisputeOfferAnswered{UserName: name, Role: role, Order: view, Amount: amount, FromMediator: fromMediator,
					Accepted: ev.Kind == services.EventDisputeOfferAccepted, Expired: status == db.OfferExpired}
			})
		case services.EventOrderSellerCancelled:
			refund := Money(order.BuyerRefundAmount, order.Currency)
			add(buyer, func(name string) emails.Email {
				return emails.OrderSellerCancelled{BuyerName: name, Order: buyerView, Seller: ev.SellerName,
					Reason: services.SellerCancelReasonText(ev.Reason, ev.Text), Refund: refund}
			})
			add(seller, func(name string) emails.Email {
				return emails.OrderCancelConfirmed{SellerName: name, Order: sellerView, Reason: services.SellerCancelReasonLabel(ev.Reason, ev.Text),
					Strikes: ev.Strikes, Limit: services.StrikesToPause, Paused: ev.ListingsPaused, BackOnSale: ev.ListingBackOnSale}
			})
		case services.EventCancelRequested, services.EventCancelRequestAnswered, services.EventOrderMutualCancelled:
			out = append(out, mutualCancelEmails(ev, add, buyer, seller, buyerView, sellerView)...)
		case services.EventOrderRefunded:
			refund := order.BuyerRefundAmount
			if refund == 0 {
				refund = order.EscrowHeld()
			}
			add(buyer, func(name string) emails.Email {
				return emails.RefundIssued{UserName: name, Order: buyerView, Refund: Money(refund, order.Currency),
					FeeRefunded: order.RefundIncludesFee, Partial: order.SellerPayoutAmount > 0, Agreed: order.RefundAgreed}
			})
		}
		return out
	}

	if ev.IsIdentity() {
		return append(out, n.identityEmails(ctx, ev, add)...)
	}

	if ev.Kind == services.EventReferralRewarded {
		add(ev.UserID, func(name string) emails.Email {
			e := emails.ReferralReward{UserName: name, Friend: ev.FriendName, Reward: Money(ev.Amount, "NGN") + " off your next escrow fee"}
			if ev.ExpiresAt != nil {
				e.Expires = *ev.ExpiresAt
			}
			return e
		})
		return out
	}

	switch ev.Kind {
	case services.EventAccountSuspended:
		add(ev.UserID, func(name string) emails.Email { return emails.AccountSuspended{UserName: name, Reason: ev.Reason} })
		return out
	case services.EventAccountReinstated:
		add(ev.UserID, func(name string) emails.Email { return emails.AccountReinstated{UserName: name} })
		return out
	case services.EventReportReviewed:
		add(ev.UserID, func(name string) emails.Email { return emails.ReportReviewed{UserName: name} })
		return out
	case services.EventStaffRoleChanged:
		add(ev.UserID, func(name string) emails.Email {
			e := emails.StaffRoleChanged{UserName: name, Role: ev.Reason, Previous: ev.Item}
			if ev.Reason == string(db.RoleMediator) && ev.Amount > 0 {
				e.Limit = Money(ev.Amount, "NGN")
			}
			return e
		})
		return out
	case services.EventCourierCostCharged:
		if c := ev.CourierRecharge; c != nil {
			add(ev.UserID, func(name string) emails.Email {
				return emails.CourierCostCharged{UserName: name, Amount: Money(c.Amount, c.Currency), Order: services.OrderNumber(c.OrderID), Item: ev.Item, Reason: ev.Reason}
			})
		}
		return out
	case services.EventReturnCostApproved, services.EventReturnCostDeclined, services.EventReturnCostCharged:
		if c := ev.ReturnCost; c != nil {
			add(ev.UserID, func(name string) emails.Email {
				switch ev.Kind {
				case services.EventReturnCostApproved:
					return emails.ReturnCostApproved{UserName: name, Amount: Money(c.Amount, c.Currency), Item: ev.Item}
				case services.EventReturnCostDeclined:
					return emails.ReturnCostDeclined{UserName: name, Amount: Money(c.ClaimedAmount, c.Currency), Item: ev.Item, Reason: ev.Reason}
				}
				return emails.ReturnCostCharged{UserName: name, Amount: Money(c.Amount, c.Currency), Item: ev.Item, Reason: ev.Reason}
			})
		}
		return out
	case services.EventListingTakenDown:
		add(ev.UserID, func(name string) emails.Email {
			return emails.ListingTakenDown{UserName: name, Item: ev.Item, Reason: ev.Reason}
		})
		return out
	case services.EventSellerStrikeRemoved:
		add(ev.UserID, func(name string) emails.Email {
			return emails.SellerStrikeRemoved{UserName: name, Strikes: ev.Strikes, Limit: services.StrikesToPause, Unpaused: ev.Unpaused}
		})
		return out
	}

	account := ev.Account
	if account == nil {
		return nil
	}
	if payout := ev.Payout; payout != nil && payout.Kind == db.PayoutKindReturnCost {
		// Paying a buyer back their return delivery cost.
		switch ev.Kind {
		case services.EventPayoutSent:
			add(payout.SellerID, func(name string) emails.Email {
				return emails.ReturnCostRepaid{UserName: name, Amount: Money(payout.Amount, payout.Currency), Account: accountName(account)}
			})
		case services.EventPayoutHeld, services.EventPayoutFailed:
			add(payout.SellerID, func(name string) emails.Email {
				return emails.ReturnCostRepaid{UserName: name, Amount: Money(payout.Amount, payout.Currency), Held: true, Reason: ev.Reason}
			})
		}
		return out
	}
	switch ev.Kind {
	case services.EventPayoutSent:
		if payout := ev.Payout; payout != nil {
			add(payout.SellerID, func(name string) emails.Email {
				return emails.PayoutSent{UserName: name, Amount: Money(payout.Amount, payout.Currency), Account: accountName(account), Reference: payout.Reference}
			})
		}
	case services.EventPayoutHeld, services.EventPayoutFailed:
		if payout := ev.Payout; payout != nil {
			add(payout.SellerID, func(name string) emails.Email {
				e := emails.PayoutFailed{UserName: name, Amount: Money(payout.Amount, payout.Currency), Reason: ev.Reason,
					Held: ev.Kind == services.EventPayoutHeld}
				if ev.Kind == services.EventPayoutFailed {
					e.Account = accountName(account)
				}
				if payout.OrderID != nil {
					e.Order = OrderRef(*payout.OrderID)
				}
				return e
			})
		}
	case services.EventPayoutAccountHeld:
		add(account.UserID, func(name string) emails.Email {
			return emails.PayoutAccountHeld{UserName: name, Account: accountName(account)}
		})
	case services.EventPayoutAccountApproved:
		add(account.UserID, func(name string) emails.Email {
			return emails.PayoutAccountApproved{UserName: name, Account: accountName(account)}
		})
	case services.EventPayoutAccountRejected:
		add(account.UserID, func(name string) emails.Email {
			return emails.PayoutAccountRejected{UserName: name, Account: accountName(account), Reason: ev.Reason}
		})
	case services.EventPayoutAccountAdded, services.EventPayoutAccountRemoved, services.EventPayoutAccountDefault:
		add(account.UserID, func(name string) emails.Email { return payoutAccountChanged(ev, name) })
	}
	return out
}

// identityEmails adds the identity-check email for ev and returns the staff
// alert to send too when a check needs a person.
func (n *Notifier) identityEmails(ctx context.Context, ev services.Event, add func(uuid.UUID, func(string) emails.Email)) []outgoing {
	var out []outgoing
	switch ev.Kind {
	case services.EventIdentitySubmitted:
		add(ev.UserID, func(name string) emails.Email { return emails.IdentityCheckStarted{UserName: name} })
	case services.EventIdentityInReview:
		add(ev.UserID, func(name string) emails.Email { return emails.IdentityNeedsReview{UserName: name} })
	case services.EventIdentityApproved:
		add(ev.UserID, func(name string) emails.Email {
			return emails.IdentityApproved{UserName: name, LegalName: ev.LegalName}
		})
	case services.EventIdentityRejected:
		add(ev.UserID, func(name string) emails.Email { return emails.IdentityRejected{UserName: name, Reason: ev.Reason} })
	case services.EventIdentityReverify:
		add(ev.UserID, func(name string) emails.Email {
			return emails.ReverificationRequired{UserName: name, Reason: ev.Reason}
		})
	}
	if ev.Kind == services.EventIdentityInReview && n.reviewInbox != "" {
		if user := n.user(ctx, ev.UserID); user != nil {
			out = append(out, outgoing{
				to:    &db.User{Email: n.reviewInbox},
				email: emails.IdentityReviewAlert{UserEmail: user.Email, JobID: ev.IdentityRef},
			})
		}
	}
	return out
}

// identityNotices are the in-app notices for identity results.
var identityNotices = map[services.EventKind][2]string{
	services.EventIdentitySubmitted: {"We're checking your identity", "Thanks for sending your selfie and ID. We'll let you know as soon as the check is done."},
	services.EventIdentityInReview:  {"Your identity check needs a closer look", "A member of our team is reviewing it. You don't need to do anything."},
	services.EventIdentityApproved:  {"You're verified", "Your identity check passed. You can now list gadgets for sale and get paid."},
	services.EventIdentityRejected:  {"We couldn't verify your identity", "Your identity check didn't pass. You can try again with a clearer photo or a different ID."},
	services.EventIdentityReverify:  {"Please verify your identity again", "Withdrawals are paused until you verify again. Your balance is safe."},
}

// postInApp records the notices for ev on each recipient's notifications
// page (see inAppNotices).
func (n *Notifier) postInApp(ctx context.Context, ev services.Event) {
	if n.inApp == nil {
		return
	}
	for _, notice := range inAppNotices(ev) {
		if ev.Kind == services.EventOrderMessage {
			// One unread "New message" per person per order, so a busy chat
			// doesn't flood the bell. The email has its own limit.
			n.chatNoticeMu.Lock()
			if !n.hasUnreadNotice(ctx, notice.to, string(ev.Kind), notice.link) {
				n.sendInApp(ctx, ev, notice)
			}
			n.chatNoticeMu.Unlock()
			continue
		}
		n.sendInApp(ctx, ev, notice)
	}
}

func (n *Notifier) sendInApp(ctx context.Context, ev services.Event, notice inAppNotice) {
	if _, err := n.inApp.SendNotification(ctx, notice.to, db.NotificationChannelInApp, string(ev.Kind), notice.title, notice.message,
		map[string]interface{}{"link": notice.link}); err != nil {
		log.Printf("[NOTIFY] in-app %s: %v", ev.Kind, err)
	}
}

// hasUnreadNotice reports whether userID has an unread in-app notice of this
// kind that links to link. If the notifier can't list notices it says no.
func (n *Notifier) hasUnreadNotice(ctx context.Context, userID uuid.UUID, kind, link string) bool {
	lister, ok := n.inApp.(UnreadLister)
	if !ok {
		return false
	}
	unread, err := lister.ListNotifications(ctx, userID, true)
	if err != nil {
		return false
	}
	for _, existing := range unread {
		if existing.IsRead || existing.TriggerEvent != kind {
			continue
		}
		var data struct {
			Link string `json:"link"`
		}
		if json.Unmarshal(existing.Data, &data) == nil && data.Link == link {
			return true
		}
	}
	return false
}

func (n *Notifier) user(ctx context.Context, id uuid.UUID) *db.User {
	if id == uuid.Nil || n.users == nil {
		return nil
	}
	user, err := n.users(ctx, id)
	if err != nil || user == nil || strings.TrimSpace(user.Email) == "" {
		return nil
	}
	return user
}

// send renders and sends one email and records the result in the email log.
// In development without a mail provider it records a preview instead.
func (n *Notifier) send(ctx context.Context, out outgoing) {
	base := n.frontendURL
	if base == "" {
		base = os.Getenv("FRONTEND_BASE_URL")
	}
	renderer, err := emails.New(strings.TrimSpace(base))
	if err != nil {
		log.Printf("[EMAIL] email templates unavailable: %v", err)
		return
	}
	msg, err := renderer.Message(out.to.Email, out.email)
	if err != nil {
		log.Printf("[EMAIL] render %s: %v", out.email.Name(), err)
		return
	}
	if n.mailer == nil || !n.mailer.Configured() {
		if os.Getenv("ENV") == "development" {
			n.record(msg, services.EmailResultPreview, nil)
			return
		}
		n.record(msg, services.EmailResultFailed, errors.New("email delivery is not configured"))
		return
	}
	if blocked, why := n.log.Blocked(msg); blocked {
		n.record(msg, services.EmailResultSuppressed, errors.New(why))
		return
	}
	if err := n.mailer.SendMessage(ctx, msg); err != nil {
		n.record(msg, services.EmailResultFailed, err)
		log.Printf("[EMAIL] %s to %s failed: %v", msg.Template, services.MaskEmail(msg.To), err)
		return
	}
	n.record(msg, services.EmailResultSent, nil)
}

func (n *Notifier) record(msg services.EmailMessage, result string, err error) {
	if n.log != nil {
		n.log.Record(msg, result, err)
	}
}

// UnassignedWhy says why staff are alerted about an unassigned case.
func UnassignedWhy(ev services.Event) string {
	hours := int(services.UnassignedAlertAfter / time.Hour)
	if ev.Since != nil {
		if h := int(time.Since(*ev.Since) / time.Hour); h > hours {
			hours = h
		}
	}
	why := "Nobody has taken this case for " + strconv.Itoa(hours) + " hours and it's waiting on staff."
	if ev.Reason == "needs_senior" {
		return why + " It needs a senior mediator or an admin."
	}
	return why + " Any mediator can take it from the queue."
}

// orderView is how an order appears in an email; amount is the total for the
// buyer and the item price (what they're paid) for the seller.
func orderView(order *db.Order, amount float64) emails.Order {
	return emails.Order{
		ID:     order.ID.String(),
		Ref:    OrderRef(order.ID),
		Item:   itemName(order),
		Amount: Money(amount, order.Currency),
	}
}

// fundsReleased is the seller's email, with the delivery fee shown when there
// was one: added to their money, or spent on the courier Scrowpoint booked.
func fundsReleased(name string, order *db.Order, view emails.Order) emails.Email {
	e := emails.OrderFundsReleased{SellerName: name, Order: view}
	if order.DeliveryFee > 0 {
		fee := Money(order.DeliveryFee, order.Currency)
		if order.CourierLabelPaid() {
			e.CourierPaid = fee
		} else {
			e.ItemPrice, e.DeliveryFee = Money(order.ItemPrice, order.Currency), fee
		}
	}
	return e
}

// receipt lists everything the buyer paid: the lines add up to the total.
func receipt(name string, order *db.Order, view emails.Order) emails.Email {
	r := emails.OrderReceipt{
		BuyerName: name,
		Order:     view,
		Price:     Money(order.ItemPrice, order.Currency),
		EscrowFee: Money(order.PlatformFee, order.Currency),
		Total:     Money(order.TotalAmount, order.Currency),
	}
	if order.DeliveryFee > 0 {
		r.Delivery, r.DeliveryLabel = Money(order.DeliveryFee, order.Currency), "Delivery"
		if order.CourierLabelPaid() {
			r.DeliveryLabel = "Courier (booked by Scrowpoint)"
		}
	}
	if order.FeeBeforeDiscount > order.PlatformFee {
		r.EscrowFee = Money(order.FeeBeforeDiscount, order.Currency)
	}
	if order.FeeDiscount > 0 {
		r.Discount = Money(order.FeeDiscount, order.Currency)
		r.DiscountLabel = "Friend discount"
		if order.FeeDiscountKind == services.DiscountFounding {
			r.DiscountLabel = "Founding member discount"
		}
	}
	if order.FeeCreditUsed > 0 {
		r.Credit = Money(order.FeeCreditUsed, order.Currency)
	}
	if order.GatewayFee > 0 {
		r.PaymentFee = Money(order.GatewayFee, order.Currency)
	}
	return r
}

// OrderRef is the short order reference shown to people: "#" and the first 8
// characters of the order ID, as the app shows it.
func OrderRef(id uuid.UUID) string {
	return "#" + strings.ToUpper(id.String()[:8])
}

func itemName(order *db.Order) string {
	if order.Listing == nil {
		return ""
	}
	return strings.TrimSpace(order.Listing.Brand + " " + order.Listing.Model)
}

func accountName(m *db.SavedPaymentMethod) string {
	if m.BankName != "" && m.AccountNumberLast4 != "" {
		return m.BankName + " •••• " + m.AccountNumberLast4
	}
	return m.MaskedDetails
}

// Money formats an amount for an email: "₦685,000" or "₦1,250.50" for naira,
// "USD 12.00" for other currencies.
func Money(amount float64, currency string) string {
	currency = strings.ToUpper(strings.TrimSpace(currency))
	negative := amount < 0
	amount = math.Abs(amount)
	kobo := int64(math.Round(amount * 100))
	whole, frac := kobo/100, kobo%100
	digits := strconv.FormatInt(whole, 10)
	var b strings.Builder
	for i, d := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(d)
	}
	number := b.String()
	if frac != 0 || (currency != "NGN" && currency != "") {
		number += "." + strconv.FormatInt(frac/10, 10) + strconv.FormatInt(frac%10, 10)
	}
	if negative {
		number = "-" + number
	}
	switch currency {
	case "NGN", "":
		return "₦" + number
	default:
		return currency + " " + number
	}
}

// RulingSummary is a ruling in words for one side: "Full refund to you",
// "₦60,000 back to the buyer, who keeps the device".
// ReturnFirstSummary is a full refund ruling that waits for the item to come
// back, in words for one side.
func ReturnFirstSummary(toBuyer bool) string {
	if toBuyer {
		return "Full refund to you once the item is back with the seller"
	}
	return "Full refund to the buyer once the item is back with you"
}

func RulingSummary(outcome string, amount float64, currency string, toBuyer bool) string {
	switch db.MediationOutcome(outcome) {
	case db.MediationOutcomeRefundBuyer:
		if toBuyer {
			return "Full refund to you"
		}
		return "Full refund to the buyer"
	case db.MediationOutcomeReleaseToSeller:
		if toBuyer {
			return "The payment is released to the seller"
		}
		return "The payment is released to you"
	case db.MediationOutcomeSplit:
		if toBuyer {
			return Money(amount, currency) + " back to you; you keep the device"
		}
		return Money(amount, currency) + " back to the buyer, who keeps the device; you get the rest"
	}
	return outcome
}

// payoutAccountChanged is the security alert for a payout account change.
func payoutAccountChanged(ev services.Event, name string) emails.PayoutAccountChanged {
	account := ev.Account
	e := emails.PayoutAccountChanged{UserName: name, Account: accountName(account), At: account.UpdatedAt,
		Default: account.IsDefault, Automatic: ev.Automatic, HoldUntil: payoutHoldUntil(account)}
	switch ev.Kind {
	case services.EventPayoutAccountRemoved:
		e.Change = emails.PayoutAccountRemoved
		if account.DeletedAt != nil {
			e.At = *account.DeletedAt
		}
	case services.EventPayoutAccountDefault:
		e.Change = emails.PayoutAccountDefault
	default:
		e.Change = emails.PayoutAccountAdded
	}
	return e
}

// payoutHoldUntil is when payouts to an untrusted account start, or nil.
func payoutHoldUntil(m *db.SavedPaymentMethod) *time.Time {
	if m.TrustedAt != nil || m.PayoutHoldUntil == nil || !m.PayoutHoldUntil.After(m.UpdatedAt) {
		return nil
	}
	until := *m.PayoutHoldUntil
	return &until
}
