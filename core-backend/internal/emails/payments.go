package emails

import (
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

// PayoutFailed says the bank returned the money.
type PayoutFailed struct {
	payments
	UserName string
	Amount   string
	Account  string
	Reason   string
}

func (PayoutFailed) Name() string { return "payout_failed" }

func (e PayoutFailed) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "Amount", Value: e.Amount}, {Label: "To", Value: e.Account}}
	if e.Reason != "" {
		rows = append(rows, Detail{Label: "Reason", Value: e.Reason})
	}
	return "Your payout didn't go through", Content{
		Preheader:  "The money is back in your Scrowpoint balance.",
		Heading:    "Your payout didn't go through",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Your bank didn't accept the payout, so the money is back in your Scrowpoint balance. Nothing is lost."},
		Details:    rows,
		Action:     wallet(links),
		After:      []string{"Check your bank details in the wallet, then try again. Reply to this email if it keeps failing."},
	}
}

// RefundIssued tells the buyer their money is coming back.
type RefundIssued struct {
	payments
	UserName string
	Order    Order
	Refund   string
}

func (RefundIssued) Name() string { return "refund_issued" }

func (e RefundIssued) Build(links Links) (string, Content) {
	return "Your refund for order " + e.Order.ref(), Content{
		Preheader:  e.Refund + " is on its way back to you.",
		Heading:    "Your refund is on its way",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've refunded the price of " + e.Order.itemOr("this order") + " to the way you paid. Card refunds can take a few working days to show."},
		Details:    append([]Detail{{Label: "Refund", Value: e.Refund}}, e.Order.details()...),
		Action:     e.Order.room(links),
		Note:       "The escrow fee isn't refunded.",
	}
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
		reason = "The name on the account doesn't match your verified legal name."
	}
	return "We're checking your payout account", Content{
		Preheader:  "Withdrawals to this account are on hold while we check it.",
		Heading:    "We're checking your payout account",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Payouts only go to bank accounts in your verified legal name. We're holding the account you added while our team checks it."},
		Details:    []Detail{{Label: "Account", Value: e.Account}, {Label: "Why", Value: reason}},
		Action:     wallet(links),
		Note:       "We'll email you when it's approved. If the name is wrong, add an account in your own name.",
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
		Preheader:  "Add a bank account in your verified legal name to withdraw.",
		Heading:    "We couldn't approve your payout account",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Payouts only go to bank accounts in your verified legal name, and we couldn't confirm that this one is yours. It can't receive payouts."},
		Details:    rows,
		Action:     wallet(links),
		After:      []string{"Add an account in your own name from your wallet. Your balance is safe and stays in your Scrowpoint wallet until then."},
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
