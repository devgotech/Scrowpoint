package emails

import (
	"strings"
	"time"
)

// StaffInvitation invites someone to join the Scrowpoint team. The link is
// single-use and opens the page where they choose their name and password.
type StaffInvitation struct {
	security
	InviterName string
	// Role is "mediator", "senior_mediator" or "support".
	Role string
	// RulingLimit is a mediator's ruling limit, shown as Limit ("₦500,000").
	Limit     string
	URL       string
	ExpiresAt time.Time
}

func (StaffInvitation) Name() string { return "staff_invitation" }

// staffRoleName is a staff role in words, with its article.
func staffRoleName(role string) (string, string) {
	switch role {
	case "senior_mediator":
		return "a senior mediator", "Senior mediators decide the bigger and riskier dispute cases, approve rulings above a mediator's limit, decide appeals and assign cases to mediators."
	case "support":
		return "a support agent", "Support agents answer customers in the support inbox and follow up courier problems."
	}
	return "a mediator", "Mediators look at the evidence in a dispute between a buyer and a seller and decide how the money held in escrow is paid out."
}

func (e StaffInvitation) Build(Links) (string, Content) {
	role, about := staffRoleName(e.Role)
	inviter := "An admin"
	if e.InviterName != "" {
		inviter = e.InviterName
	}
	paras := []string{inviter + " has invited you to join Scrowpoint as " + role + ".", about}
	if e.Role == "mediator" && e.Limit != "" {
		paras = append(paras, "You can rule on cases up to "+e.Limit+" (the item price). A senior mediator approves rulings above that.")
	}
	return "You're invited to join Scrowpoint as " + role, Content{
		Preheader:  "Set up your staff account. The link works once and expires " + When(e.ExpiresAt) + ".",
		Heading:    "Join the Scrowpoint team",
		Paragraphs: paras,
		Action:     &Action{Label: "Set up your account", URL: e.URL},
		After: []string{
			"The link works once and expires on " + When(e.ExpiresAt) + ". You'll choose your name and a password of at least 12 characters.",
			"Button not working? Paste this link into your browser: " + e.URL,
		},
		Note: "If you weren't expecting this, ignore this email; no account is created unless you use the link.",
	}
}

// StaffRoleChanged tells a staff member an admin changed their role. Role
// and Previous are "mediator", "senior_mediator" or "support"; Limit is a
// mediator's ruling limit ("₦500,000").
type StaffRoleChanged struct {
	security
	UserName string
	Role     string
	Previous string
	Limit    string
}

func (StaffRoleChanged) Name() string { return "staff_role_changed" }

func (e StaffRoleChanged) Build(links Links) (string, Content) {
	role, about := staffRoleName(e.Role)
	previous, _ := staffRoleName(e.Previous)
	paras := []string{"An admin changed your Scrowpoint role from " + previous + " to " + role + ". It applies from your next click in the dashboard.", about}
	if e.Role == "mediator" && e.Limit != "" {
		paras = append(paras, "You can rule on cases up to "+e.Limit+" (the item price). A senior mediator approves rulings above that.")
	}
	paras = append(paras, "Any open dispute cases your new role can't hold went back to the queue for someone else to take.")
	return "Your Scrowpoint role is now " + strings.TrimPrefix(strings.TrimPrefix(role, "a "), "an "), Content{
		Preheader:  "You're now " + role + ".",
		Heading:    "Your role changed",
		Greeting:   greet(e.UserName),
		Paragraphs: paras,
		Action:     &Action{Label: "Open the dashboard", URL: links.URL("/admin")},
		Note:       "If you weren't expecting this, reply to this email or ask an admin.",
	}
}
