package emails

// Return delivery cost emails (D4): the buyer hears whether their return
// receipt was approved and when the money is sent; the seller hears that the
// cost will come out of their next payouts. Sent as payments email.

func walletAction(links Links, label string) *Action {
	return &Action{Label: label, URL: links.URL("/seller/wallet")}
}

// ReturnCostApproved tells the buyer their return delivery cost will be paid
// back once it has been taken from the seller's next payout.
type ReturnCostApproved struct {
	payments
	UserName string
	Amount   string
	Item     string
}

func (ReturnCostApproved) Name() string { return "return_cost_approved" }

func (e ReturnCostApproved) Build(links Links) (string, Content) {
	return "We'll pay back your return delivery cost", Content{
		Preheader:  e.Amount + " is coming back to you.",
		Heading:    "Your return delivery cost is approved",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We checked your receipt. The seller pays for the return, so we take it from their next payout and then send it to your bank account."},
		Details:    detailsWithItem(e.Item, Detail{Label: "Amount", Value: e.Amount}),
		Action:     walletAction(links, "Check my bank account"),
		After: []string{
			"This happens once the seller's next sale is paid out, so it can take a while. We'll email you when it's sent.",
			"We send it to a bank account in your name, so add one in your wallet if you haven't (it needs your ID verified).",
		},
	}
}

// ReturnCostDeclined tells the buyer their return receipt wasn't approved.
type ReturnCostDeclined struct {
	payments
	UserName string
	Amount   string
	Item     string
	Reason   string
}

func (ReturnCostDeclined) Name() string { return "return_cost_declined" }

func (e ReturnCostDeclined) Build(links Links) (string, Content) {
	return "We couldn't approve your return delivery cost", Content{
		Preheader:  "About the " + e.Amount + " you claimed.",
		Heading:    "We couldn't approve your return delivery cost",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We looked at the receipt you sent for returning the device and couldn't approve it."},
		Details:    detailsWithItem(e.Item, Detail{Label: "You claimed", Value: e.Amount}, Detail{Label: "Why", Value: e.Reason}),
		Note:       "If you think this is wrong, reply to this email. A person reads every reply.",
	}
}

// ReturnCostCharged tells the seller a return delivery cost will be taken
// from their next payouts.
type ReturnCostCharged struct {
	payments
	UserName string
	Amount   string
	Item     string
	Reason   string
}

func (ReturnCostCharged) Name() string { return "return_cost_charged" }

func (e ReturnCostCharged) Build(links Links) (string, Content) {
	return "A return delivery cost will come out of your next payout", Content{
		Preheader:  e.Amount + " for the buyer's return.",
		Heading:    "You owe the buyer's return delivery cost",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"The dispute was settled in the buyer's favour, so you pay what it cost them to send the device back. We take it from your next payouts and send it to the buyer."},
		Details:    detailsWithItem(e.Item, Detail{Label: "Amount", Value: e.Amount}, Detail{Label: "Our notes", Value: e.Reason}),
		Action:     walletAction(links, "Go to my wallet"),
		Note:       "If you think this is wrong, reply to this email before your next sale is paid out.",
	}
}

// ReturnCostRepaid tells the buyer the money was sent, or that it couldn't
// be sent yet and why.
type ReturnCostRepaid struct {
	payments
	UserName string
	Amount   string
	Account  string // when sent
	Reason   string // when it can't be sent yet
	Held     bool
}

func (ReturnCostRepaid) Name() string { return "return_cost_repaid" }

func (e ReturnCostRepaid) Build(links Links) (string, Content) {
	if e.Held {
		return "Add a bank account to get your return delivery cost", Content{
			Preheader:  "We're ready to send " + e.Amount + ".",
			Heading:    "We can't send your return delivery cost yet",
			Greeting:   greet(e.UserName),
			Paragraphs: []string{"The seller has paid for your return and the money is ready, but we can't send it to you yet."},
			Details:    []Detail{{Label: "Amount", Value: e.Amount}, {Label: "What to do", Value: e.Reason}},
			Action:     walletAction(links, "Add a bank account"),
			After:      []string{"We send it automatically as soon as this is sorted."},
		}
	}
	return "Your return delivery cost is on its way", Content{
		Preheader:  e.Amount + " sent to " + e.Account + ".",
		Heading:    "Your return delivery cost is on its way",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've sent what you paid to return the device to your bank account. It shows there once your bank has processed it."},
		Details:    []Detail{{Label: "Amount", Value: e.Amount}, {Label: "To", Value: e.Account}},
		Action:     walletAction(links, "Go to my wallet"),
	}
}

func detailsWithItem(item string, rows ...Detail) []Detail {
	if item == "" {
		return rows
	}
	return append([]Detail{{Label: "Gadget", Value: item}}, rows...)
}

// CourierCostCharged tells the seller the courier cost Scrowpoint paid on a
// refunded order will be taken from their next payout.
type CourierCostCharged struct {
	payments
	UserName string
	Amount   string
	Order    string // short order number, e.g. "#1A2B3C4D"
	Item     string
	Reason   string
}

func (CourierCostCharged) Name() string { return "courier_cost_charged" }

func (e CourierCostCharged) Build(links Links) (string, Content) {
	return "The courier cost for order " + e.Order + " comes out of your next payout", Content{
		Preheader:  e.Amount + " for the courier on order " + e.Order + ".",
		Heading:    "The courier cost comes out of your next payout",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{e.Amount + " for the courier on order " + e.Order + " will be taken from your next payout. The order was refunded to the buyer because of a problem with the item, and we had already paid the courier to collect it. If your next payout is smaller than this, we take the rest from the ones after it."},
		Details:    detailsWithItem(e.Item, Detail{Label: "Order", Value: e.Order}, Detail{Label: "Courier cost", Value: e.Amount}, Detail{Label: "Why", Value: e.Reason}),
		Action:     walletAction(links, "Go to my wallet"),
		Note:       "If you think this is wrong, reply to this email before your next sale is paid out.",
	}
}
