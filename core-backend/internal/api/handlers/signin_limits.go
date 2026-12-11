package handlers

import (
	"net/http"
	"time"

	"core-backend/internal/emails"
)

// Limits on emailed codes and links (password reset, email verification,
// password set, email change, account recovery and deletion codes), so they
// can't be used to flood an inbox.
const (
	emailCodeWindow = time.Hour
	// passwordResetsPerAccount per email (known or not) per hour.
	passwordResetsPerAccount = 3
	// emailCodesPerAccount for the other codes, per account per hour.
	emailCodesPerAccount = 5
	// emailCodesPerAddress per kind of code, per address per hour.
	emailCodesPerAddress = 20
)

// signInLimited records a sign-in attempt from this address and returns how
// long the caller must wait (0: go on). Both the per-address cap and the
// account's wait after repeated failures apply; account is the normalized
// email, which needn't have an account.
func (h *AuthHandler) signInLimited(r *http.Request, account string) time.Duration {
	if h.signIns != nil {
		if wait := h.signIns.wait(account); wait > 0 {
			return wait
		}
	}
	if h.limits != nil {
		if ok, wait := h.limits.take(addressRules("signin", r, signInAttemptsPerAddress, signInAddressWindow)...); !ok {
			return wait
		}
	}
	return 0
}

// signInFailed counts a wrong password or two-step code against the account
// and, once per run of failures, emails the owner (if the account exists).
func (h *AuthHandler) signInFailed(account string) {
	if h.signIns == nil || account == "" {
		return
	}
	if !h.signIns.fail(account) {
		return
	}
	if email, ok := h.authService.AccountEmail(account); ok {
		h.sendLater(email, emails.SignInAttemptsAlert{Failures: signInAlertAt, At: time.Now()})
	}
}

// signInSucceeded clears the account's failures.
func (h *AuthHandler) signInSucceeded(account string) {
	if h.signIns != nil && account != "" {
		h.signIns.clear(account)
	}
}

// emailCodeLimited records a request for an emailed code of one kind and
// returns how long the caller must wait (0: go on). account is whatever
// identifies the inbox owner (user id or normalized email).
func (h *AuthHandler) emailCodeLimited(r *http.Request, kind, account string, perAccount int) time.Duration {
	if h.limits == nil {
		return 0
	}
	rules := append(addressRules("code-"+kind, r, emailCodesPerAddress, emailCodeWindow),
		limitRule{key: "code-" + kind + "-account:" + account, max: perAccount, window: emailCodeWindow})
	if ok, wait := h.limits.take(rules...); !ok {
		return wait
	}
	return 0
}
