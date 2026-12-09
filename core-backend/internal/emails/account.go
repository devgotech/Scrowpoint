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

// AccountDeletionCode confirms the person asked to delete their account.
type AccountDeletionCode struct {
	security
	Code string
}

func (AccountDeletionCode) Name() string { return "account_deletion_code" }

func (e AccountDeletionCode) Build(Links) (string, Content) {
	return "Confirm deleting your Scrowpoint account", Content{
		Preheader:  "Enter this code to delete your account. This can't be undone.",
		Heading:    "Delete your account?",
		Paragraphs: []string{"Someone asked to delete your Scrowpoint account. If it was you, enter this code to confirm. Deleting can't be undone."},
		Code:       e.Code,
		CodeNote:   "It expires in 15 minutes.",
		Note:       "If it wasn't you, ignore this email and change your password. Nothing is deleted without this code.",
	}
}

// PasswordSetCode is the code for setting a password from Settings without
// the current one.
type PasswordSetCode struct {
	security
	Code string
}

func (PasswordSetCode) Name() string { return "password_set_code" }

func (e PasswordSetCode) Build(Links) (string, Content) {
	return "Your code to set a Scrowpoint password", Content{
		Preheader:  "Enter this code in Settings to set your password.",
		Heading:    "Set your password",
		Paragraphs: []string{"Someone asked to set a new password for your Scrowpoint account. If it was you, enter this code in Settings."},
		Code:       e.Code,
		CodeNote:   "It expires in 15 minutes.",
		Note:       "If it wasn't you, ignore this email: your password stays as it is. Someone may be signed in to your account, so check your signed-in devices in Settings.",
	}
}

// AccountDeleted confirms the account is gone and says what we keep.
type AccountDeleted struct {
	security
	UserName string
}

func (AccountDeleted) Name() string { return "account_deleted" }

func (e AccountDeleted) Build(Links) (string, Content) {
	return "Your Scrowpoint account is deleted", Content{
		Preheader: "Your profile, sign-in and saved payment details are gone.",
		Heading:   "Your account is deleted",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"We've deleted your Scrowpoint account. Your profile, sign-in, saved cards, bank accounts, saved items and listings are gone, and you've been signed out everywhere.",
			"The law requires us to keep records of past orders, payments, disputes and identity checks for a few years. They show you as \"Deleted user\" and are only used for legal, tax and fraud purposes.",
			"You can sign up again with this email whenever you like. It starts a new account.",
		},
		Note: "If you didn't delete your account, reply to this email straight away.",
	}
}
