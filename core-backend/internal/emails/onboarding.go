package emails

import (
	"net/url"
	"time"

	"core-backend/internal/services"
)

// Onboarding emails. Sent from hello@mail.scrowpoint.com with replies going to
// hello@. Welcome goes out once, when a new account's email is confirmed.

type onboarding struct{}

func (onboarding) Category() services.EmailCategory { return services.EmailOnboarding }

// Welcome greets a new account.
type Welcome struct {
	onboarding
	UserName string
}

func (Welcome) Name() string { return "welcome" }

func (e Welcome) Build(links Links) (string, Content) {
	return "Welcome to Scrowpoint", Content{
		Preheader:  "Buy and sell secondhand gadgets without the risk.",
		Heading:    "Welcome to Scrowpoint",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Scrowpoint holds the buyer's money in escrow until they've received and inspected the gadget. Buyers never pay for something that doesn't arrive, and sellers know the money is there before they ship."},
		Steps: []string{
			"Browse the marketplace, or list a gadget you want to sell.",
			"Buyers pay into escrow. The seller ships with tracking.",
			"The buyer inspects for 48 hours, then the seller is paid.",
		},
		Action: &Action{Label: "Explore the marketplace", URL: links.URL("/marketplace")},
		After:  []string{"Selling? Verify your identity first. It takes a selfie and a government ID."},
	}
}

// WaitlistConfirmed thanks someone for joining the waitlist.
type WaitlistConfirmed struct {
	onboarding
	UserName string
	// ReferralCode, when set, adds the person's invite link to the email.
	ReferralCode string
}

func (WaitlistConfirmed) Name() string { return "waitlist_confirmed" }

func (e WaitlistConfirmed) Build(links Links) (string, Content) {
	paragraphs := []string{"Thanks for joining the Scrowpoint waitlist. We're opening the marketplace in stages, and we'll email you as soon as your place is ready."}
	action := &Action{Label: "How escrow works", URL: links.URL("/trust-and-safety")}
	if e.ReferralCode != "" {
		paragraphs = append(paragraphs, "Each friend who joins with your invite link moves you up the list.")
		action = &Action{Label: "See my place and invite link", URL: links.URL("/waitlist?code=" + url.QueryEscape(e.ReferralCode))}
	}
	return "You're on the Scrowpoint waitlist", Content{
		Preheader:  "We'll email you as soon as your place is ready.",
		Heading:    "You're on the list",
		Greeting:   greet(e.UserName),
		Paragraphs: paragraphs,
		Action:     action,
	}
}

// FoundingCohort invites someone from the waitlist into the first group.
type FoundingCohort struct {
	onboarding
	UserName string
	// InviteCode is the person's waitlist code. The link carries it so the
	// account they create is linked to their founding place.
	InviteCode string
	// JoinURL overrides the link.
	JoinURL string
}

func (FoundingCohort) Name() string { return "founding_cohort" }

func (e FoundingCohort) Build(links Links) (string, Content) {
	link := e.JoinURL
	if link == "" {
		link = links.URL("/register")
		if e.InviteCode != "" {
			link = links.URL("/register?invite=" + url.QueryEscape(e.InviteCode))
		}
	}
	return "Your place in Scrowpoint's founding group is ready", Content{
		Preheader: "Your first purchase is fee-free, up to ₦3,000 of fees.",
		Heading:   "Your place is ready",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"You're in Scrowpoint's founding group: among the first to buy and sell gadgets with escrow. Create your account with the button below to claim your place. Sign up with this email address, or use the button, so we can match your account to your place.",
			"As a founding member, your first purchase is fee-free (we cover up to ₦3,000 of the escrow fee) if you make it within 90 days of claiming your place. Your profile also carries a founding member badge.",
		},
		Action: &Action{Label: "Claim my place", URL: link},
		Note:   "Tell us what works and what doesn't. Reply to any email and a person on the team reads it.",
	}
}

// ReferralReward tells someone a friend they invited finished their first
// purchase, which earned them fee credit.
type ReferralReward struct {
	onboarding
	UserName string
	Friend   string    // the referred person's first name
	Reward   string    // e.g. "₦2,000 off your next escrow fee"
	Expires  time.Time // optional: when the credit runs out
}

func (ReferralReward) Name() string { return "referral_reward" }

func (e ReferralReward) Build(links Links) (string, Content) {
	friend := e.Friend
	if friend == "" {
		friend = "Someone you invited"
	}
	details := []Detail{{Label: "Your reward", Value: e.Reward}}
	if !e.Expires.IsZero() {
		details = append(details, Detail{Label: "Use it by", Value: e.Expires.In(wat).Format("2 Jan 2006")})
	}
	return "You earned fee credit", Content{
		Preheader: e.Reward,
		Heading:   "You earned fee credit",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			friend + " finished their first purchase on Scrowpoint through your invite. Thanks for spreading the word.",
			"Your credit comes off the escrow fee on your next purchase automatically.",
		},
		Details: details,
		Action:  &Action{Label: "See your credit", URL: links.URL("/settings/profile")},
	}
}
