package emails

// Account standing: an admin suspended or reinstated the account. Sent as
// security email, with replies going to support.

// AccountSuspended tells a user their account was suspended and why.
type AccountSuspended struct {
	security
	UserName string
	Reason   string
}

func (AccountSuspended) Name() string { return "account_suspended" }

func (e AccountSuspended) Build(Links) (string, Content) {
	return "Your Scrowpoint account is suspended", Content{
		Preheader: "You can't sign in, buy or sell for now.",
		Heading:   "Your account is suspended",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"Our team has suspended your Scrowpoint account. You've been signed out, and you can't sign in, buy or sell until it's reinstated. Your listings are hidden from the marketplace.",
			"Money already held for an order isn't lost: our team settles each open order with the other side.",
		},
		Details: []Detail{{Label: "Reason", Value: e.Reason}},
		Note:    "If you think this is a mistake, reply to this email and tell us why. A person reads every reply.",
	}
}

// AccountReinstated tells a user their suspension was lifted.
type AccountReinstated struct {
	security
	UserName string
}

func (AccountReinstated) Name() string { return "account_reinstated" }

func (e AccountReinstated) Build(links Links) (string, Content) {
	return "Your Scrowpoint account is active again", Content{
		Preheader:  "Your suspension has been lifted.",
		Heading:    "Your account is active again",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We've lifted the suspension on your Scrowpoint account. You can sign in, buy and sell again. Listings that were live are back on the marketplace."},
		Action:     &Action{Label: "Sign in", URL: links.URL("/login")},
		Note:       "Questions? Reply to this email.",
	}
}
