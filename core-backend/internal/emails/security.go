package emails

import (
	"time"

	"core-backend/internal/services"
)

// Account-security emails: codes, resets and alerts. Sent from
// security@mail.scrowpoint.com with replies going to support@.

type security struct{}

func (security) Category() services.EmailCategory { return services.EmailSecurity }

const notYou = "If this wasn't you, change your password straight away and reply to this email so our team can help."

// EmailVerification sends the code that confirms a new account's email.
// Resend marks a code sent again from the sign-up screen.
type EmailVerification struct {
	security
	UserName string
	Code     string
	Resend   bool
}

func (e EmailVerification) Name() string {
	if e.Resend {
		return "email_verification_resend"
	}
	return "email_verification"
}

func (e EmailVerification) Build(Links) (string, Content) {
	subject := "Verify your Scrowpoint email"
	if e.Resend {
		subject = "Your Scrowpoint verification code"
	}
	return subject, Content{
		Preheader:  "Your code is " + e.Code + ". It expires in 10 minutes.",
		Heading:    "Verify your email address",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"You're one step from buying and selling gadgets with escrow. Enter this code on the sign-up screen to confirm your email address."},
		Code:       e.Code,
		CodeNote:   "It expires in 10 minutes.",
		Note:       "If you didn't create a Scrowpoint account, you can ignore this email.",
	}
}

// PasswordReset sends the link that sets a new password.
type PasswordReset struct {
	security
	ResetURL string
}

func (PasswordReset) Name() string { return "password_reset" }

func (e PasswordReset) Build(Links) (string, Content) {
	return "Reset your Scrowpoint password", Content{
		Preheader:  "Use the link inside to choose a new password. It expires in one hour.",
		Heading:    "Reset your password",
		Paragraphs: []string{"We got a request to reset the password for your Scrowpoint account. Choose a new one with the button below. The link expires in one hour."},
		Action:     &Action{Label: "Choose a new password", URL: e.ResetURL},
		After:      []string{"Button not working? Paste this link into your browser: " + e.ResetURL},
		Note:       "If you didn't ask to reset your password, ignore this email. Your password stays the same.",
	}
}

// EmailChangeCurrent goes to the current address when someone asks to change it.
type EmailChangeCurrent struct {
	security
	Code string
}

func (EmailChangeCurrent) Name() string { return "email_change_current" }

func (e EmailChangeCurrent) Build(Links) (string, Content) {
	return "Confirm your Scrowpoint email change", Content{
		Preheader:  "Someone asked to change the sign-in email on your account.",
		Heading:    "Confirm your email change",
		Paragraphs: []string{"Someone asked to change the sign-in email on your Scrowpoint account. If it was you, enter this code to confirm."},
		Code:       e.Code,
		CodeNote:   "It expires in 10 minutes.",
		Note:       "If it wasn't you, ignore this email and change your password. Your sign-in email stays the same.",
	}
}

// EmailChangeNew goes to the new address to prove the user can read it.
type EmailChangeNew struct {
	security
	Code string
}

func (EmailChangeNew) Name() string { return "email_change_new" }

func (e EmailChangeNew) Build(Links) (string, Content) {
	return "Verify your new Scrowpoint email", Content{
		Preheader:  "Enter this code to use this address for Scrowpoint.",
		Heading:    "Verify your new email",
		Paragraphs: []string{"Enter this code to confirm this address for your Scrowpoint account."},
		Code:       e.Code,
		CodeNote:   "It expires in 10 minutes.",
		Note:       "If you didn't ask to use this address for Scrowpoint, you can ignore this email.",
	}
}

// EmailChangedAlert tells the old address that the sign-in email changed.
type EmailChangedAlert struct {
	security
	NewEmail string
	At       time.Time
}

func (EmailChangedAlert) Name() string { return "email_changed_alert" }

func (e EmailChangedAlert) Build(Links) (string, Content) {
	c := Content{
		Preheader:  "The sign-in email on your Scrowpoint account was changed.",
		Heading:    "Your sign-in email was changed",
		Paragraphs: []string{"The sign-in email on your Scrowpoint account is now " + e.NewEmail + ". We'll send account emails there from now on."},
		Note:       "If you didn't do this, reply to this email straight away so our team can lock the account.",
	}
	if !e.At.IsZero() {
		c.Details = []Detail{{Label: "Changed", Value: When(e.At)}}
	}
	return "Your Scrowpoint email was changed", c
}

// AccountRecoveryCode confirms a request to remove two-step sign-in.
type AccountRecoveryCode struct {
	security
	Code string
}

func (AccountRecoveryCode) Name() string { return "account_recovery_code" }

func (e AccountRecoveryCode) Build(Links) (string, Content) {
	return "Your Scrowpoint account recovery code", Content{
		Preheader: "Someone asked to remove two-step sign-in from your account.",
		Heading:   "Confirm your recovery request",
		Paragraphs: []string{
			"Someone signed in to your Scrowpoint account with your password and asked to remove two-step sign-in, because the authenticator app and recovery codes were lost.",
			"If this was you, enter this code. Our team will then review the request.",
		},
		Code:     e.Code,
		CodeNote: "It expires in 15 minutes.",
		Note:     "If this wasn't you, someone knows your password. Sign in with your authenticator app to cancel the request, then change your password straight away.",
	}
}

// AccountRecoveryApproved tells the user two-step sign-in was removed.
type AccountRecoveryApproved struct {
	security
	PayoutsPausedUntil time.Time
	IdentityRecheck    bool
}

func (AccountRecoveryApproved) Name() string { return "account_recovery_approved" }

func (e AccountRecoveryApproved) Build(links Links) (string, Content) {
	steps := []string{
		"Sign in with your password. Every device was signed out.",
		"Turn two-step sign-in back on in Settings, under Security.",
	}
	if e.IdentityRecheck {
		steps = append(steps, "Verify your identity again. It must match the name on your account.")
	}
	var details []Detail
	var after []string
	if !e.PayoutsPausedUntil.IsZero() {
		details = []Detail{{Label: "Withdrawals paused until", Value: When(e.PayoutsPausedUntil)}}
		after = []string{"For your protection, withdrawals and payout account changes stay paused until the time above."}
	}
	return "Your Scrowpoint account was recovered", Content{
		Preheader:  "Two-step sign-in was removed. Sign in and turn it back on.",
		Heading:    "Your account is recovered",
		Paragraphs: []string{"We confirmed your request and removed two-step sign-in from your account."},
		Steps:      steps,
		Details:    details,
		Action:     &Action{Label: "Sign in", URL: links.URL("/login")},
		After:      after,
		Note:       "If you didn't ask for this, reply to this email straight away.",
	}
}

// AccountRecoveryDeclined tells the user the recovery request was refused.
type AccountRecoveryDeclined struct {
	security
	Reason string
}

func (AccountRecoveryDeclined) Name() string { return "account_recovery_declined" }

func (e AccountRecoveryDeclined) Build(Links) (string, Content) {
	c := Content{
		Preheader:  "We couldn't confirm that the recovery request came from you.",
		Heading:    "We couldn't recover your account",
		Paragraphs: []string{"We couldn't confirm that the recovery request came from you, so two-step sign-in stays on."},
		After:      []string{"If you still can't sign in, reply to this email and we'll help."},
	}
	if e.Reason != "" {
		c.Details = []Detail{{Label: "Reason", Value: e.Reason}}
	}
	return "Your Scrowpoint account recovery was declined", c
}

// NewSignInAlert tells the user about a sign-in from a browser or device the
// account hasn't used before.
type NewSignInAlert struct {
	security
	Device   string // e.g. "Chrome on Windows"
	Location string // approximate, e.g. "Lagos, Nigeria"
	At       time.Time
}

func (NewSignInAlert) Name() string { return "new_signin_alert" }

func (e NewSignInAlert) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "When", Value: When(e.At)}}
	if e.Device != "" {
		rows = append(rows, Detail{Label: "Device", Value: e.Device})
	}
	if e.Location != "" {
		rows = append(rows, Detail{Label: "Near", Value: e.Location})
	}
	return "New sign-in to your Scrowpoint account", Content{
		Preheader:  "Was this you? A new device signed in to your account.",
		Heading:    "New sign-in to your account",
		Paragraphs: []string{"Your Scrowpoint account was just signed in to from a device we haven't seen before."},
		Details:    rows,
		After:      []string{"If this was you, there's nothing to do."},
		Action:     &Action{Label: "Review account security", URL: links.URL("/settings/profile")},
		Note:       notYou,
	}
}

// SignInAttemptsAlert tells the owner that someone keeps getting the password
// (or two-step code) wrong. Sent once per run of failed sign-ins.
type SignInAttemptsAlert struct {
	security
	Failures int
	At       time.Time
}

func (SignInAttemptsAlert) Name() string { return "signin_attempts_alert" }

func (e SignInAttemptsAlert) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "When", Value: When(e.At)}}
	if e.Failures > 0 {
		rows = append(rows, Detail{Label: "Failed tries", Value: itoa(e.Failures)})
	}
	return "Someone tried to sign in to your Scrowpoint account", Content{
		Preheader: "Several sign-in attempts with the wrong password. Your account is safe.",
		Heading:   "Someone tried to sign in to your account",
		Paragraphs: []string{
			"Someone tried to sign in to your Scrowpoint account several times with the wrong password. They didn't get in, and we're slowing down further tries.",
		},
		Details: rows,
		After:   []string{"If this was you, there's nothing to do. You can sign in again in a few minutes, or reset your password now."},
		Action:  &Action{Label: "Reset your password", URL: links.URL("/forgot-password")},
		Note:    "If this wasn't you, reset your password and turn on two-step sign-in in Settings, under Security.",
	}
}

// GoogleLinked tells the user a Google account can now sign in to theirs.
type GoogleLinked struct {
	security
	GoogleEmail string
	// Replaced: a different Google account was linked before.
	Replaced bool
	At       time.Time
}

func (GoogleLinked) Name() string { return "google_linked" }

func (e GoogleLinked) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "When", Value: When(e.At)}}
	if e.GoogleEmail != "" {
		rows = append(rows, Detail{Label: "Google account", Value: e.GoogleEmail})
	}
	para := "You can now sign in to your Scrowpoint account with Google."
	if e.Replaced {
		para = "A different Google account can now sign in to your Scrowpoint account. The one linked before no longer can."
	}
	return "Google sign-in was linked to your Scrowpoint account", Content{
		Preheader:  "Was this you? A Google account can now sign in to your account.",
		Heading:    "Google sign-in linked",
		Paragraphs: []string{para},
		Details:    rows,
		After:      []string{"If this was you, there's nothing to do."},
		Action:     &Action{Label: "Review account security", URL: links.URL("/settings/profile")},
		Note:       notYou,
	}
}

// GoogleUnlinked tells the user Google can no longer sign in to their account.
type GoogleUnlinked struct {
	security
	GoogleEmail string
	At          time.Time
}

func (GoogleUnlinked) Name() string { return "google_unlinked" }

func (e GoogleUnlinked) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "When", Value: When(e.At)}}
	if e.GoogleEmail != "" {
		rows = append(rows, Detail{Label: "Google account", Value: e.GoogleEmail})
	}
	return "Google sign-in was removed from your Scrowpoint account", Content{
		Preheader:  "Was this you? Google can no longer sign in to your account.",
		Heading:    "Google sign-in removed",
		Paragraphs: []string{"Google can no longer be used to sign in to your Scrowpoint account. You can still sign in with your password."},
		Details:    rows,
		After:      []string{"If this was you, there's nothing to do."},
		Action:     &Action{Label: "Review account security", URL: links.URL("/settings/profile")},
		Note:       notYou,
	}
}

// TwoFactorChanged tells the user two-step sign-in was turned on or off. (Planned.)
type TwoFactorChanged struct {
	security
	Enabled bool
	At      time.Time
}

func (TwoFactorChanged) Name() string { return "two_factor_changed" }

func (e TwoFactorChanged) Build(links Links) (string, Content) {
	if e.Enabled {
		return "Two-step sign-in is on", Content{
			Preheader:  "Your account now asks for a code from your authenticator app.",
			Heading:    "Two-step sign-in is on",
			Paragraphs: []string{"Your Scrowpoint account now asks for a code from your authenticator app when you sign in and when you withdraw money.", "Keep your recovery codes somewhere safe. They're the only way in if you lose your phone."},
			Details:    []Detail{{Label: "Turned on", Value: When(e.At)}},
			Note:       notYou,
		}
	}
	return "Two-step sign-in was turned off", Content{
		Preheader:  "Your account no longer asks for an authenticator code.",
		Heading:    "Two-step sign-in is off",
		Paragraphs: []string{"Two-step sign-in was turned off for your Scrowpoint account. Anyone with your password can now sign in."},
		Details:    []Detail{{Label: "Turned off", Value: When(e.At)}},
		Action:     &Action{Label: "Turn it back on", URL: links.URL("/settings/profile")},
		Note:       notYou,
	}
}

// PasswordChangeAttemptsAlert tells the owner that someone signed in to their
// account keeps getting the current password wrong in Settings: whoever has
// the session is guessing it, to change it and lock the owner out.
type PasswordChangeAttemptsAlert struct {
	security
	Failures int
	At       time.Time
}

func (PasswordChangeAttemptsAlert) Name() string { return "password_change_attempts_alert" }

func (e PasswordChangeAttemptsAlert) Build(links Links) (string, Content) {
	rows := []Detail{{Label: "When", Value: When(e.At)}}
	if e.Failures > 0 {
		rows = append(rows, Detail{Label: "Wrong tries", Value: itoa(e.Failures)})
	}
	return "Someone tried to change your Scrowpoint password", Content{
		Preheader: "Several tries with the wrong current password. Your password hasn't changed.",
		Heading:   "Someone tried to change your password",
		Paragraphs: []string{
			"Someone signed in to your Scrowpoint account tried to change its password several times with the wrong current password. Your password hasn't changed, and we're slowing down further tries.",
		},
		Details: rows,
		After:   []string{"If this was you, there's nothing to do. You can try again in a few minutes."},
		Action:  &Action{Label: "Review account security", URL: links.URL("/settings/profile")},
		Note:    "If this wasn't you, someone else is signed in to your account. In Settings, under Security, sign out your other devices, change your password and turn on two-step sign-in.",
	}
}

// PasswordChanged confirms a password change (other devices are signed out).
type PasswordChanged struct {
	security
	At time.Time
}

func (PasswordChanged) Name() string { return "password_changed" }

func (e PasswordChanged) Build(Links) (string, Content) {
	return "Your Scrowpoint password was changed", Content{
		Preheader:  "Your password was just changed.",
		Heading:    "Your password was changed",
		Paragraphs: []string{"The password for your Scrowpoint account was changed, and other devices were signed out."},
		Details:    []Detail{{Label: "Changed", Value: When(e.At)}},
		Note:       "If you didn't do this, reset your password from the sign-in page and reply to this email straight away.",
	}
}

// Payout account changes, for PayoutAccountChanged.
const (
	PayoutAccountAdded   = "added"
	PayoutAccountRemoved = "removed"
	PayoutAccountDefault = "default"
)

// securityPage is Settings > Security, where a seller signs other devices
// out and changes their password.
const securityPage = "/settings/profile#security"

// PayoutAccountChanged tells the seller at once that a payout bank account
// was added, removed or made the default, because swapping in their own
// account is the first thing someone does after taking over a login. Account
// is the bank name and last 4 digits only ("GTBank •••• 4821").
type PayoutAccountChanged struct {
	security
	UserName string
	Change   string // PayoutAccountAdded, PayoutAccountRemoved or PayoutAccountDefault
	Account  string
	At       time.Time
	// Default: an added account is now the default for payouts.
	Default bool
	// Automatic: it became the default because the default was removed.
	Automatic bool
	// HoldUntil: payouts to it start then (a new or newly default account).
	HoldUntil *time.Time
}

func (PayoutAccountChanged) Name() string { return "payout_account_changed" }

func (e PayoutAccountChanged) Build(links Links) (string, Content) {
	subject, heading, para := "A payout account was added to your Scrowpoint account", "Payout account added",
		e.Account+" was added as a payout bank account on your Scrowpoint account."
	switch e.Change {
	case PayoutAccountRemoved:
		subject, heading = "A payout account was removed from your Scrowpoint account", "Payout account removed"
		para = e.Account + " was removed from your Scrowpoint account. Payouts won't go to it any more."
	case PayoutAccountDefault:
		subject, heading = "Your payouts now go to a different bank account", "Default payout account changed"
		para = e.Account + " is now the default bank account for your payouts."
		if e.Automatic {
			para = "Your default payout account was removed, so " + e.Account + " is now the default bank account for your payouts."
		}
	default:
		if e.Default {
			para = e.Account + " was added to your Scrowpoint account and is now the default bank account for your payouts."
		}
	}
	paragraphs := []string{para}
	rows := []Detail{{Label: "Account", Value: e.Account}, {Label: "When", Value: When(e.At)}}
	if e.HoldUntil != nil && e.Change != PayoutAccountRemoved {
		paragraphs = append(paragraphs, "For your safety, payouts to it start at "+When(*e.HoldUntil)+". If this was you, you can start them sooner by confirming the account with a code from your wallet.")
		rows = append(rows, Detail{Label: "Payouts start", Value: When(*e.HoldUntil)})
	}
	return subject, Content{
		Preheader:  "Was this you? " + heading + ".",
		Heading:    heading,
		Greeting:   greet(e.UserName),
		Paragraphs: paragraphs,
		Details:    rows,
		After:      []string{"If this was you, there's nothing to do. Wasn't you? Secure your account now: change your password, sign out other devices and remove any account you don't recognise."},
		Action:     &Action{Label: "Secure your account", URL: links.URL(securityPage)},
		Note:       notYou,
	}
}

// PayoutAccountConfirmCode is the code that confirms a new payout account,
// so payouts to it start without waiting 24 hours.
type PayoutAccountConfirmCode struct {
	security
	Code    string
	Account string
}

func (PayoutAccountConfirmCode) Name() string { return "payout_account_confirm_code" }

func (e PayoutAccountConfirmCode) Build(links Links) (string, Content) {
	return "Your code to confirm a payout account", Content{
		Preheader:  "Enter this code in your wallet to confirm " + e.Account + ".",
		Heading:    "Confirm your payout account",
		Paragraphs: []string{"Someone asked to confirm " + e.Account + " as a payout account on your Scrowpoint account. If it was you, enter this code in your wallet and payouts to it can start straight away."},
		Code:       e.Code,
		CodeNote:   "It expires in 10 minutes.",
		Note:       "If it wasn't you, don't share this code with anyone, and secure your account in Settings, under Security: someone may be signed in to your account.",
		Action:     &Action{Label: "Secure your account", URL: links.URL(securityPage)},
	}
}
