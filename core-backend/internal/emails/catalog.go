package emails

import "time"

// Samples returns every template filled with example data, in the order of
// context_docs/7_email_architecture.md. The preview command and the tests
// render all of them, so a new template belongs here too.
func Samples() []Email {
	at := time.Date(2026, 12, 5, 18, 30, 0, 0, wat)
	order := Order{ID: "3f2a9c1b-7d4e-4a8b-9c0d-1e2f3a4b5c6d", Ref: "#3F2A9C1B", Item: "Apple iPhone 14 Pro", Amount: "₦685,000"}
	return []Email{
		EmailVerification{UserName: "Ada Obi", Code: "482913"},
		EmailVerification{UserName: "Ada Obi", Code: "120577", Resend: true},
		PasswordReset{ResetURL: "https://www.scrowpoint.com/forgot-password?token=example"},
		StaffInvitation{InviterName: "Jerry", Role: "mediator", Limit: "₦500,000", URL: "https://www.scrowpoint.com/mediator-invite?token=example", ExpiresAt: at.Add(24 * time.Hour)},
		StaffInvitation{InviterName: "Jerry", Role: "senior_mediator", URL: "https://www.scrowpoint.com/mediator-invite?token=example", ExpiresAt: at.Add(24 * time.Hour)},
		EmailChangeCurrent{Code: "731044"},
		EmailChangeNew{Code: "602918"},
		EmailChangedAlert{NewEmail: "ada.obi@example.com", At: at},
		AccountRecoveryCode{Code: "918273"},
		AccountRecoveryApproved{PayoutsPausedUntil: at.Add(72 * time.Hour), IdentityRecheck: true},
		AccountRecoveryDeclined{Reason: "The selfie didn't match the ID on the account."},
		NewSignInAlert{Device: "Chrome on Windows", Location: "Lagos, Nigeria", At: at},
		GoogleLinked{GoogleEmail: "ada.obi@gmail.com", At: at},
		TwoFactorChanged{Enabled: true, At: at},
		TwoFactorChanged{Enabled: false, At: at},
		PasswordChanged{At: at},
		AccountSuspended{UserName: "Tunde Bakare", Reason: "Three buyers reported phones that didn't match the listing photos."},
		AccountReinstated{UserName: "Tunde Bakare"},
		AccountDeletionCode{Code: "550271"},
		PasswordSetCode{Code: "604218"},
		AccountDeleted{UserName: "Ada Obi"},
		ReportReviewed{UserName: "Ada Obi"},
		ReturnCostApproved{UserName: "Ada Obi", Amount: "₦6,500", Item: "Apple iPhone 13"},
		ReturnCostDeclined{UserName: "Ada Obi", Amount: "₦6,500", Item: "Apple iPhone 13", Reason: "The receipt is for a different date and route."},
		ReturnCostCharged{UserName: "Tunde Bakare", Amount: "₦6,500", Item: "Apple iPhone 13", Reason: "The phone had a replaced screen not shown in the listing."},
		ReturnCostRepaid{UserName: "Ada Obi", Amount: "₦6,500", Account: "Access Bank •••• 1180"},
		ReturnCostRepaid{UserName: "Ada Obi", Amount: "₦6,500", Held: true, Reason: "Add a bank account in your own name so we can pay you."},
		ListingTakenDown{UserName: "Tunde Bakare", Item: "Apple iPhone 14 Pro", Reason: "The IMEI is on a stolen-phone list."},

		OrderPlaced{BuyerName: "Ada Obi", Order: order},
		OrderFundsHeld{BuyerName: "Ada Obi", Order: order},
		OrderShipNow{SellerName: "Tunde Bakare", Order: order, ShipBy: at.Add(48 * time.Hour)},
		OrderShipped{BuyerName: "Ada Obi", Order: order, Courier: "GIG Logistics", Tracking: "GIG-7741-2290"},
		OrderDelivered{BuyerName: "Ada Obi", Order: order, InspectionEnds: at.Add(48 * time.Hour)},
		OrderInspectionEnding{BuyerName: "Ada Obi", Order: order, InspectionEnds: at.Add(12 * time.Hour)},
		OrderFundsReleased{SellerName: "Tunde Bakare", Order: order},
		OrderCancelled{UserName: "Tunde Bakare", Role: Seller, Order: order},
		OrderCancelled{UserName: "Tunde Bakare", Role: Seller, Order: order, Lapsed: true},
		OrderCancelled{UserName: "Ada Obi", Role: Buyer, Order: order, Lapsed: true},
		OrderMessage{UserName: "Tunde Bakare", SenderName: "Ada", Text: "Could you share the tracking number?", Order: order},
		OrderReceipt{BuyerName: "Ada Obi", Order: order, Price: "₦685,000", EscrowFee: "₦10,275", PaymentFee: "₦2,000", Total: "₦697,275", PaidAt: at},

		PayoutRequested{UserName: "Tunde Bakare", Amount: "₦674,725", Account: "GTBank •••• 4821"},
		PayoutSent{UserName: "Tunde Bakare", Amount: "₦674,725", Account: "GTBank •••• 4821", Reference: "PSTK-93820144"},
		PayoutFailed{UserName: "Tunde Bakare", Amount: "₦674,725", Account: "GTBank •••• 4821", Order: "#3F2A9C1B", Reason: "Your bank didn't accept the payout (failed). Check your bank details or add another account; we'll try again."},
		PayoutFailed{UserName: "Tunde Bakare", Amount: "₦674,725", Order: "#3F2A9C1B", Held: true, Reason: "Add a bank account in your own name so we can pay you."},
		RefundIssued{UserName: "Ada Obi", Order: order, Refund: "₦685,000"},
		PayoutAccountHeld{UserName: "Tunde Bakare", Account: "Access Bank •••• 1180"},
		PayoutAccountApproved{UserName: "Tunde Bakare", Account: "Access Bank •••• 1180"},
		PayoutAccountRejected{UserName: "Tunde Bakare", Account: "Access Bank •••• 1180", Reason: "The account is in a company's name, not yours."},
		PayoutFreeze{UserName: "Tunde Bakare", Until: at.Add(72 * time.Hour), Because: "you changed your sign-in email"},

		IdentityCheckStarted{UserName: "Tunde Bakare"},
		IdentityApproved{UserName: "Tunde Bakare", LegalName: "Babatunde Olumide Bakare"},
		IdentityNeedsReview{UserName: "Tunde Bakare"},
		IdentityRejected{UserName: "Tunde Bakare", Reason: "The ID photo was too blurry to read."},
		ReverificationRequired{UserName: "Tunde Bakare", Reason: "Account recovery: confirm your identity before withdrawals resume."},

		DisputeOpened{UserName: "Ada Obi", Role: Buyer, Order: order, Reason: "Battery health is 71%, the listing said 92%.", Due: at.Add(24 * time.Hour)},
		DisputeOpened{UserName: "Tunde Bakare", Role: Seller, Order: order, Reason: "Battery health is 71%, the listing said 92%.", Due: at.Add(24 * time.Hour)},
		DisputeOfferMade{UserName: "Ada Obi", Role: Buyer, Order: order, Amount: "₦225,000", Note: "Sorry about the crack. The courier damaged the box.", Due: at.Add(48 * time.Hour)},
		DisputeOfferMade{UserName: "Tunde Bakare", Role: Seller, Order: order, Amount: "₦150,000", Note: "The packing photo shows the screen intact; the crack is likely from delivery.", FromMediator: true, Due: at.Add(48 * time.Hour)},
		DisputeOfferAnswered{UserName: "Tunde Bakare", Role: Seller, Order: order, Amount: "₦225,000", Accepted: true},
		DisputeOfferAnswered{UserName: "Tunde Bakare", Role: Seller, Order: order, Amount: "₦225,000", Expired: true},
		DisputeEvidenceRequested{UserName: "Ada Obi", Order: order, Request: "A screenshot of Settings > Battery > Battery Health, and the unboxing video.", Due: at.Add(24 * time.Hour)},
		DisputeMediatorAssigned{UserName: "Ada Obi", Order: order, Mediator: "Chiamaka"},
		DisputeVerdict{UserName: "Ada Obi", Order: order, Outcome: "Full refund to the buyer", Summary: "The battery screenshot and the unboxing video show 71% battery health on arrival. The listing promised 92%.", AppealBy: at.Add(24 * time.Hour)},
		DisputeAppealReceived{UserName: "Tunde Bakare", Order: order, DecideBy: at.Add(48 * time.Hour)},
		DisputeAppealReceived{UserName: "Ada Obi", Order: order, ByOtherSide: true, Appellant: "seller", DecideBy: at.Add(48 * time.Hour)},
		DisputeAppealDecided{UserName: "Tunde Bakare", Order: order, Outcome: "Full refund to the buyer", Summary: "The evidence supports the original decision.", Upheld: true},
		DisputeSentToMediator{UserName: "Ada Obi", Role: Buyer, Order: order},
		DisputeSentToMediator{UserName: "Tunde Bakare", Role: Seller, Order: order, Missed: true},
		DisputeReturnShipped{UserName: "Tunde Bakare", Order: order, Carrier: "GIG Logistics", Tracking: "GIG-7741-3310"},
		DisputeReturn{UserName: "Ada Obi", Order: order, ReturnBy: at.Add(72 * time.Hour), Instructions: "Send it with GIG Logistics to:\nTunde Bakare\n14 Allen Avenue, Ikeja, Lagos"},

		SupportTicketReceived{UserName: "Ada Obi", Ticket: "SUP-1042"},
		SupportReply{UserName: "Ada Obi", Ticket: "SUP-1042", StaffName: "Kemi from Scrowpoint", Text: "Thanks for waiting. Your payout was held because the bank name didn't match your verified name.\n\nAdd an account in your own name and it will go through."},
		SupportReply{UserName: "Ada Obi", Ticket: "SUP-1042", StaffName: "Kemi from Scrowpoint", Text: "Glad that's sorted. I'm closing this chat now.", Closed: true},
		SupportTicketAlert{New: true, Ticket: "SUP-1042", From: "Ada Obi <ada@example.com> (signed in: account email)", Topic: "payments", OrderID: "SP-48213", Text: "My payout has been pending for two days. Can you check?"},
		SupportTicketAlert{Ticket: "SUP-1042", From: "Ada Obi <ada@example.com> (signed in: account email)", Text: "Any update?"},

		Welcome{UserName: "Ada Obi"},
		WaitlistConfirmed{UserName: "Ada Obi", ReferralCode: "SP-C1-ADA4F2"},
		FoundingCohort{UserName: "Ada Obi", InviteCode: "SP-C1-ADA4F2"},
		ReferralReward{UserName: "Ada Obi", Friend: "Tunde", Reward: "₦2,000 off your next escrow fee", Expires: time.Date(2027, 6, 7, 12, 0, 0, 0, time.UTC)},

		RecoveryRequestAlert{UserEmail: "ada@example.com", RequestID: "rec_7f31", At: at},
		PayoutAccountHeldAlert{UserEmail: "tunde@example.com", LegalName: "Babatunde Olumide Bakare", Account: "Access Bank •••• 1180 (T. Adeyemi)", Reason: "Account name doesn't match the verified name."},
		IdentityReviewAlert{UserEmail: "tunde@example.com", JobID: "job_000231"},
		DisputeEscalatedAlert{CaseID: "DSP-118", Order: order, Why: "Overdue: no decision 72 hours after both sides responded."},
		WebhookFailedAlert{Provider: "Paystack", Event: "transfer.success", Error: "order SP-48213 not found", At: at},
	}
}
