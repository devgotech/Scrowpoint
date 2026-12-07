package emails

import "core-backend/internal/services"

// Identity-check emails (Smile ID). Sent from verify@mail.scrowpoint.com with
// replies going to support@. (Planned.)

type verification struct{}

func (verification) Category() services.EmailCategory { return services.EmailVerification }

func verifyAction(links Links, label string) *Action {
	return &Action{Label: label, URL: links.URL("/verify-identity")}
}

// IdentityCheckStarted confirms a submitted selfie and ID.
type IdentityCheckStarted struct {
	verification
	UserName string
}

func (IdentityCheckStarted) Name() string { return "identity_check_started" }

func (e IdentityCheckStarted) Build(links Links) (string, Content) {
	return "We're checking your identity", Content{
		Preheader:  "We'll email you as soon as the check is done.",
		Heading:    "We're checking your identity",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Thanks for sending your selfie and ID. We're checking them now and we'll email you as soon as the check is done."},
		Action:     verifyAction(links, "See my verification"),
	}
}

// IdentityApproved says the user is verified and can sell.
type IdentityApproved struct {
	verification
	UserName  string
	LegalName string
}

func (IdentityApproved) Name() string { return "identity_approved" }

func (e IdentityApproved) Build(links Links) (string, Content) {
	c := Content{
		Preheader:  "You can now sell and get paid.",
		Heading:    "You're verified",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Your identity check passed. You can now list gadgets for sale and get paid."},
		Action:     &Action{Label: "List a gadget", URL: links.URL("/seller/post-gadget")},
	}
	if e.LegalName != "" {
		c.Details = []Detail{{Label: "Verified legal name", Value: e.LegalName}}
		c.Note = "Payout bank accounts must be in this name."
	}
	return "You're verified on Scrowpoint", c
}

// IdentityNeedsReview says a person has to look at the check.
type IdentityNeedsReview struct {
	verification
	UserName string
}

func (IdentityNeedsReview) Name() string { return "identity_needs_review" }

func (e IdentityNeedsReview) Build(links Links) (string, Content) {
	return "Your identity check needs a closer look", Content{
		Preheader:  "A member of our team is reviewing it. You don't need to do anything.",
		Heading:    "Your check needs a closer look",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"The automatic check couldn't finish on its own, so a member of our team is reviewing it. You don't need to do anything; we'll email you with the result."},
		Action:     verifyAction(links, "See my verification"),
	}
}

// IdentityRejected says the check failed and how to try again.
type IdentityRejected struct {
	verification
	UserName string
	Reason   string
}

func (IdentityRejected) Name() string { return "identity_rejected" }

func (e IdentityRejected) Build(links Links) (string, Content) {
	c := Content{
		Preheader:  "You can try again with a clearer photo or a different ID.",
		Heading:    "We couldn't verify your identity",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Your identity check didn't pass, so you can't sell on Scrowpoint yet."},
		Steps: []string{
			"Use a government ID that hasn't expired.",
			"Take the photos in good light, with the whole ID in the frame.",
			"Make sure the selfie shows your face clearly, without glasses or a hat.",
		},
		Action: verifyAction(links, "Try again"),
		Note:   "Think this is a mistake? Reply to this email.",
	}
	if e.Reason != "" {
		c.Details = []Detail{{Label: "Reason", Value: e.Reason}}
	}
	return "Your identity check didn't pass", c
}

// ReverificationRequired asks a verified user to verify again.
type ReverificationRequired struct {
	verification
	UserName string
	Reason   string
}

func (ReverificationRequired) Name() string { return "reverification_required" }

func (e ReverificationRequired) Build(links Links) (string, Content) {
	c := Content{
		Preheader:  "Please verify your identity again to keep selling and withdrawing.",
		Heading:    "Please verify your identity again",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"We need you to verify your identity again. Until you do, withdrawals are paused. Your balance is safe."},
		Action:     verifyAction(links, "Verify my identity"),
		Note:       "Your new check must match the name on your account.",
	}
	if e.Reason != "" {
		c.Details = []Detail{{Label: "Why", Value: e.Reason}}
	}
	return "Please verify your identity again", c
}
