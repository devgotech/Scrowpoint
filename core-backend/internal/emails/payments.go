package emails

import (
	"strconv"
	"strings"
	"time"

	"core-backend/internal/services"
)

// Payment emails: payouts, refunds and payout accounts. Sent from
// payments@mail.scrowpoint.com with replies going to payments@. (Planned.)

type payments struct{}

func (payments) Category() services.EmailCategory { return services.EmailPayments }

func wallet(links Links) *Action {
	return &Action{Label: "Go to my wallet", URL: links.URL("/seller/wallet")}
}

// addBankPath opens the add-bank form on the wallet page.
const addBankPath = "/seller/wallet?add=bank"

// heldPayoutAction goes straight to the add-bank form when the reason a
// payout is held says to add an account ("Add a bank account..."), and to the
// wallet otherwise.
func heldPayoutAction(links Links, reason string) *Action {
	if strings.HasPrefix(reason, "Add ") {
		return &Action{Label: "Add bank account", URL: links.URL(addBankPath)}
	}
	return wallet(links)
}

// PayoutRequested confirms a withdrawal request.
type PayoutRequested struct {
	payments
	UserName string
	Amount   string
	Account  string // e.g. "GTBank •••• 4821"
}

func (PayoutRequested) Name() string { return "payout_requested" }

func (e PayoutRequested) Build(links Links) (string, Content) {
	return "We've received your withdrawal request", Content{
		Preheader:  e.Amount + " to " + e.Account + ".",
		Heading:    "Withdrawal requested",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've received your request and we're sending the money to your bank account. We'll email you when it's on its way."},
		Details:    []Detail{{Label: "Amount", Value: e.Amount}, {Label: "To", Value: e.Account}},
		Action:     wallet(links),
		Note:       "If you didn't ask for this, reply to this email straight away.",
	}
}

// PayoutSent confirms the money left Scrowpoint.
type PayoutSent struct {
	payments
	UserName  string
	Amount    string
	Account   string
	Reference string
}

func (PayoutSent) Name() string { return "payout_sent" }

func (e PayoutSent) Build(links Links) (string, Content) {
	return "Your payout of " + e.Amount + " is on its way", Content{
		Preheader:  "Sent to " + e.Account + ". Reference " + e.Reference + ".",
		Heading:    "Your payout is on its way",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've sent the money to your bank account. It shows there once your bank has processed it."},
		Details:    []Detail{{Label: "Amount", Value: e.Amount}, {Label: "To", Value: e.Account}, {Label: "Reference", Value: e.Reference}},
		Action:     wallet(links),
	}
}

// PayoutFailed says an order's payout couldn't be sent, or the bank didn't
// accept it, and what the seller can do. The money is safe and is sent again
// once the cause is fixed.
type PayoutFailed struct {
	payments
	UserName string
	Amount   string
	Account  string // optional: the account it was sent to
	Order    string // optional: the order reference, e.g. "#3F2A9C1B"
	Reason   string
	// Held: it hasn't been sent yet (no usable account, identity not
	// verified...), rather than refused by the bank.
	Held bool
}

func (PayoutFailed) Name() string { return "payout_failed" }

func (e PayoutFailed) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "Amount", Value: e.Amount}}
	if e.Order != "" {
		rows = append(rows, Detail{Label: "Order", Value: e.Order})
	}
	if e.Account != "" {
		rows = append(rows, Detail{Label: "To", Value: e.Account})
	}
	if e.Reason != "" {
		rows = append(rows, Detail{Label: "What to do", Value: e.Reason})
	}
	subject, lead := "Your payout didn't go through", "Your bank didn't accept the payout. The money is safe with us."
	if e.Held {
		subject, lead = "We can't send your payout yet", "Your buyer's payment has been released to you, but we can't send it to your bank yet. The money is safe with us."
	}
	return subject, Content{
		Preheader:  lead,
		Heading:    subject,
		Greeting:   greet(e.UserName),
		Paragraphs: []string{lead},
		Details:    rows,
		Action:     heldPayoutAction(links, e.Reason),
		After:      []string{"We send it automatically as soon as this is sorted. Reply to this email if you need help."},
	}
}

// RefundIssued tells the buyer their money is coming back.
type RefundIssued struct {
	payments
	UserName string
	Order    Order
	Refund   string
	// FeeRefunded: the escrow fee came back too. Partial: the item price was
	// split with the seller.
	FeeRefunded bool
	Partial     bool
	// Agreed: the buyer accepted the seller's offer and kept the device.
	Agreed bool
}

func (RefundIssued) Name() string { return "refund_issued" }

func (e RefundIssued) Build(links Links) (string, Content) {
	return "Your refund for order " + e.Order.ref(), Content{
		Preheader:  e.Refund + " is on its way back to you.",
		Heading:    "Your refund is on its way",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{refundLead(e), "It goes back to the card or bank account you paid with. Card refunds can take 5 to 10 working days to show."},
		Details:    append([]Detail{{Label: "Refund", Value: e.Refund}}, e.Order.details()...),
		Action:     e.Order.room(links),
		Note:       refundNote(e),
	}
}

func refundLead(e RefundIssued) string {
	switch {
	case e.Agreed:
		return "You and the seller agreed a partial refund and you kept " + e.Order.itemOr("the device") + ". We're refunding the amount you agreed."
	case e.Partial:
		return "The mediator ruled a partial refund on " + e.Order.itemOr("this order") + ", which you keep. We're refunding the amount they set."
	case e.FeeRefunded:
		return "We're refunding everything you paid for " + e.Order.itemOr("this order") + "."
	}
	return "We're refunding the price of " + e.Order.itemOr("this order") + "."
}

func refundNote(e RefundIssued) string {
	if e.FeeRefunded {
		return "The escrow fee and the payment processing fee are included."
	}
	return "The escrow fee and the payment processing fee aren't refunded."
}

// PayoutAccountHeld says a new payout account needs checking.
type PayoutAccountHeld struct {
	payments
	UserName string
	Account  string
	Reason   string
}

func (PayoutAccountHeld) Name() string { return "payout_account_held" }

func (e PayoutAccountHeld) Build(links Links) (string, Content) {
	reason := e.Reason
	if reason == "" {
		reason = "The name on the account doesn't match your verified legal name or business name."
	}
	return "We're checking your payout account", Content{
		Preheader:  "Withdrawals to this account are on hold while we check it.",
		Heading:    "We're checking your payout account",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Payouts only go to bank accounts in your verified legal name or your verified business's name. We're holding the account you added while our team checks it."},
		Details:    []Detail{{Label: "Account", Value: e.Account}, {Label: "Why", Value: reason}},
		Action:     wallet(links),
		Note:       "We'll email you when it's approved. If the name is wrong, add an account in your name or your verified business's name.",
	}
}

// PayoutAccountApproved says the account can receive payouts.
type PayoutAccountApproved struct {
	payments
	UserName string
	Account  string
}

func (PayoutAccountApproved) Name() string { return "payout_account_approved" }

func (e PayoutAccountApproved) Build(links Links) (string, Content) {
	return "Your payout account is approved", Content{
		Preheader:  e.Account + " can now receive payouts.",
		Heading:    "Your payout account is approved",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've checked your bank account and it can now receive payouts."},
		Details:    []Detail{{Label: "Account", Value: e.Account}},
		Action:     wallet(links),
	}
}

// PayoutAccountRejected says a held account can't receive payouts.
type PayoutAccountRejected struct {
	payments
	UserName string
	Account  string
	Reason   string
}

func (PayoutAccountRejected) Name() string { return "payout_account_rejected" }

func (e PayoutAccountRejected) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "Account", Value: e.Account}}
	if e.Reason != "" {
		rows = append(rows, Detail{Label: "Why", Value: e.Reason})
	}
	return "We couldn't approve your payout account", Content{
		Preheader:  "Add a bank account in your verified legal name or business name.",
		Heading:    "We couldn't approve your payout account",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Payouts only go to bank accounts in your verified legal name or your verified business's name, and we couldn't confirm that this one is yours. It can't receive payouts."},
		Details:    rows,
		Action:     wallet(links),
		After:      []string{"Add an account in your name or your verified business's name from your wallet. Your balance is safe and stays in your Scrowpoint wallet until then."},
		Note:       "Think this is a mistake? Reply to this email.",
	}
}

// PayoutFreeze says withdrawals are paused for 72 hours after a security change.
type PayoutFreeze struct {
	payments
	UserName string
	Until    time.Time
	Because  string // e.g. "you changed your sign-in email"
}

func (PayoutFreeze) Name() string { return "payout_freeze" }

func (e PayoutFreeze) Build(links Links) (string, Content) {
	why := "a security setting on your account changed"
	if e.Because != "" {
		why = e.Because
	}
	return "Withdrawals are paused for 72 hours", Content{
		Preheader:  "A safety hold after a change to your account.",
		Heading:    "Withdrawals are paused for 72 hours",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Because " + why + ", we've paused withdrawals and payout account changes for 72 hours. It's a safety hold that stops someone who got into your account from taking your money. Your balance is safe."},
		Details:    []Detail{{Label: "Paused until", Value: When(e.Until)}},
		Action:     wallet(links),
		Note:       "If you didn't make this change, reply to this email straight away.",
	}
}

// PayoutStatement sends a seller the payout statement they asked for, with a
// PDF and a spreadsheet attached by the caller.
type PayoutStatement struct {
	payments
	UserName   string
	Period     string // "1 Dec 2026 to 31 Dec 2026"
	PaidOut    string // "₦1,240,000"
	OnTheWay   string
	Deductions string
	Count      int // payouts in the period
}

func (PayoutStatement) Name() string { return "payout_statement" }

func (e PayoutStatement) Build(links Links) (string, Content) {
	payouts := "payouts"
	if e.Count == 1 {
		payouts = "payout"
	}
	return "Your payout statement", Content{
		Preheader: "Your payouts from " + e.Period + ".",
		Heading:   "Your payout statement",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"Here's the statement you asked for, covering " + e.Period + " (" + strconv.Itoa(e.Count) + " " + payouts + ").",
			"The statement is attached as a PDF and a spreadsheet (CSV).",
		},
		Details: []Detail{
			{Label: "Period", Value: e.Period},
			{Label: "Paid out", Value: e.PaidOut},
			{Label: "Still on its way", Value: e.OnTheWay},
			{Label: "Return and courier costs kept", Value: e.Deductions},
		},
		Action: wallet(links),
		Note:   "If you didn't ask for this statement, change your password and reply to this email.",
	}
}

// PayoutStatementSentElsewhere tells the account's own address that a payout
// statement went to a different address.
type PayoutStatementSentElsewhere struct {
	security
	UserName string
	Period   string
	SentTo   string
}

func (PayoutStatementSentElsewhere) Name() string { return "payout_statement_sent_elsewhere" }

func (e PayoutStatementSentElsewhere) Build(Links) (string, Content) {
	return "Your payout statement was sent to another address", Content{
		Preheader:  "A payout statement was sent to " + e.SentTo + ".",
		Heading:    "Statement sent to another address",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"A payout statement for " + e.Period + " was sent to " + e.SentTo + ". If this wasn't you, change your password."},
		Note:       notYou,
	}
}
