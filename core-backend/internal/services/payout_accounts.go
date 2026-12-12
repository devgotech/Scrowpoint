package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Payout bank accounts: the server resolves the account name itself (never
// trusting the browser), compares it with the seller's verified legal name,
// and holds mismatches for admin review. Only matched or approved accounts
// can receive payouts.

// Name-match states for a payout bank account.
const (
	PayoutNameMatched  = "matched"  // bank name matches the verified legal name
	PayoutNameReview   = "review"   // mismatch, waiting for an admin
	PayoutNameApproved = "approved" // mismatch, approved by an admin
	PayoutNameRejected = "rejected" // mismatch, rejected by an admin
)

// testMismatchAccount is a local-testing account number whose resolved name
// never matches, to exercise the review path without a live Paystack key.
const testMismatchAccount = "0000000001"

var (
	ErrPayoutKYCRequired     = errors.New("verify your identity before adding a payout account or withdrawing")
	ErrPayoutAccountNotFound = errors.New("payout account not found")
	ErrPayoutAccountNotReady = errors.New("this payout account is waiting for review; you can withdraw once it's approved")
	ErrBankLookupUnavailable = errors.New("bank account verification is unavailable right now; please try again later")
	ErrBankAccountNotFound   = errors.New("we couldn't find that account; check the number and bank")
	ErrBankLookupBusy        = errors.New("too many bank name checks right now; please try again in a few minutes")
	// ErrBankLookupTestLimit is Paystack's test-mode cap of 3 real-bank lookups a day.
	ErrBankLookupTestLimit = errors.New("this test server has used up today's bank name checks (Paystack test mode allows 3 a day); try again tomorrow")
)

// resolveTTL is how long a resolved account name is reused.
const resolveTTL = 30 * time.Minute

type resolvedName struct {
	name    string
	expires time.Time
}

// resolveCache holds recent account-name lookups by bank code and number.
type resolveCache struct {
	mu      sync.Mutex
	entries map[string]resolvedName
}

func (c *resolveCache) get(key string, now time.Time) (string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || now.After(e.expires) {
		return "", false
	}
	return e.name, true
}

func (c *resolveCache) put(key, name string, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[string]resolvedName{}
	}
	for k, e := range c.entries {
		if now.After(e.expires) {
			delete(c.entries, k)
		}
	}
	c.entries[key] = resolvedName{name: name, expires: now.Add(resolveTTL)}
}

// AddPayoutAccountInput is what the seller submits; the server resolves the rest.
type AddPayoutAccountInput struct {
	AccountNumber string `json:"accountNumber"`
	BankCode      string `json:"bankCode"`
	IsDefault     bool   `json:"isDefault"`
	// AccountType is "personal" (default) or "business".
	AccountType string `json:"accountType"`
}

// Payout account types.
const (
	PayoutAccountPersonal = "personal"
	PayoutAccountBusiness = "business"
)

// payoutLegalName is the name payouts are matched against: the official name
// from the ID record, or the account name for manually approved users.
func payoutLegalName(user *db.User) string {
	if strings.TrimSpace(user.LegalName) != "" {
		return user.LegalName
	}
	return user.Name
}

// AddPayoutAccount resolves a Nigerian bank account and saves it as a payout
// method, marked matched or held for review depending on the name check.
func (s *PaymentService) AddPayoutAccount(ctx context.Context, userID uuid.UUID, in AddPayoutAccountInput) (*db.SavedPaymentMethod, error) {
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if db.IsStaffRole(user.Role) {
		return nil, ErrStaffCannotTrade
	}
	if user.KYCStatus != db.KYCApproved {
		return nil, ErrPayoutKYCRequired
	}
	if s.authService.PayoutRecoveryHold(userID) != nil {
		return nil, ErrPayoutRecoveryHold
	}
	accountNumber := strings.TrimSpace(in.AccountNumber)
	if len(accountNumber) != 10 || strings.Trim(accountNumber, "0123456789") != "" {
		return nil, errors.New("enter a valid 10-digit account number")
	}
	bankCode := strings.TrimSpace(in.BankCode)
	if bankCode == "" {
		return nil, errors.New("choose your bank")
	}
	accountType := strings.ToLower(strings.TrimSpace(in.AccountType))
	if accountType == "" {
		accountType = PayoutAccountPersonal
	}
	if accountType != PayoutAccountPersonal && accountType != PayoutAccountBusiness {
		return nil, errors.New("choose a personal or business account")
	}
	business := s.BusinessForUser(userID)
	if business != nil && business.Status != db.BusinessVerified {
		business = nil
	}
	if accountType == PayoutAccountBusiness && business == nil {
		return nil, ErrBusinessNotVerified
	}

	accountName, provider, err := s.lookupAccountName(ctx, accountNumber, bankCode, user)
	if err != nil {
		return nil, err
	}
	if provider == "test" && accountType == PayoutAccountBusiness && accountNumber != testMismatchAccount {
		accountName = business.BusinessName
	}
	legalName := payoutLegalName(user)
	status, note := PayoutNameMatched, ""
	switch {
	case accountType == PayoutAccountPersonal && NamesMatch(legalName, accountName):
	case business != nil && BusinessNamesMatch(business.BusinessName, accountName):
		// In the verified business's name, whichever type was picked.
		accountType = PayoutAccountBusiness
	case accountType == PayoutAccountBusiness:
		status = PayoutNameReview
		note = fmt.Sprintf("Bank account name %q doesn't match verified business %q", accountName, business.BusinessName)
	default:
		status = PayoutNameReview
		note = fmt.Sprintf("Bank account name %q doesn't match verified name %q", accountName, legalName)
	}

	// Register it with Paystack now, while we have the full number: only the
	// last 4 digits are kept, and transfers need the recipient code.
	recipient := ""
	if s.hasLivePaystackKey() {
		recipient, err = s.createTransferRecipient(ctx, accountName, accountNumber, bankCode)
		if err != nil {
			log.Printf("[PAYOUT] create transfer recipient for user %s: %v", userID, err)
			return nil, ErrBankLookupUnavailable
		}
	}

	bankName := nigerianBankDirectory[bankCode]
	if bankName == "" {
		bankName = "Bank " + bankCode
	}
	last4 := accountNumber[len(accountNumber)-4:]
	now := s.clock()

	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.paymentMethods[userID] {
		if existing.DeletedAt == nil && existing.Type == db.PaymentMethodTypeBank && existing.BankCode == bankCode &&
			existing.AccountNumberLast4 == last4 && existing.AccountName == accountName {
			return nil, errors.New("this bank account is already saved")
		}
	}
	isDefault := in.IsDefault || len(s.paymentMethods[userID]) == 0
	// The first bank account ever is trusted: there's nothing to swap it
	// from. Any later one waits 24 hours before its first payout.
	firstEver := !s.hadBankAccountLocked(userID)
	if isDefault {
		for _, m := range s.paymentMethods[userID] {
			m.IsDefault = false
		}
	}
	method := &db.SavedPaymentMethod{
		ID:                 uuid.New(),
		UserID:             userID,
		Type:               db.PaymentMethodTypeBank,
		MaskedDetails:      fmt.Sprintf("%s •••• %s", bankName, last4),
		BankName:           bankName,
		BankCode:           bankCode,
		AccountNumberLast4: last4,
		AccountName:        accountName,
		NameMatchStatus:    status,
		NameMatchNote:      note,
		ResolvedBy:         provider,
		AccountType:        accountType,
		IsDefault:          isDefault,
		CreatedAt:          now,
		UpdatedAt:          now,
	}
	if firstEver {
		trusted := now
		method.TrustedAt = &trusted
	} else {
		holdUntrustedLocked(method, now)
	}
	s.paymentMethods[userID] = append(s.paymentMethods[userID], method)
	if recipient != "" {
		s.recipientCodes[method.ID] = recipient
	}
	s.events.emit(accountEvent(EventPayoutAccountAdded, method))
	if status == PayoutNameReview {
		log.Printf("[PAYOUT] Account %s for user %s held for review: %s", method.ID, userID, note)
		s.events.emit(accountEvent(EventPayoutAccountHeld, method))
	}
	return method, nil
}

// lookupAccountName asks Paystack for the bank's account name. Without a real
// Paystack key it uses a clearly marked test mode, which is refused in
// production.
func (s *PaymentService) lookupAccountName(ctx context.Context, accountNumber, bankCode string, user *db.User) (string, string, error) {
	if s.hasLivePaystackKey() {
		cacheKey := bankCode + ":" + accountNumber
		if name, ok := s.resolved.get(cacheKey, time.Now()); ok {
			return name, "paystack", nil
		}
		endpoint := fmt.Sprintf("%s/bank/resolve?account_number=%s&bank_code=%s",
			strings.TrimRight(s.paystackAPIURLOrDefault(), "/"), url.QueryEscape(accountNumber), url.QueryEscape(bankCode))
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return "", "", err
		}
		req.Header.Set("Authorization", "Bearer "+s.paystackSecret)
		client := s.httpClient
		if client == nil {
			client = &http.Client{Timeout: 10 * time.Second}
		}
		res, err := client.Do(req)
		if err != nil {
			return "", "", ErrBankLookupUnavailable
		}
		defer res.Body.Close()
		var body struct {
			Status  bool   `json:"status"`
			Message string `json:"message"`
			Data    struct {
				AccountName string `json:"account_name"`
			} `json:"data"`
		}
		_ = json.NewDecoder(res.Body).Decode(&body)
		if res.StatusCode == http.StatusOK && body.Status && body.Data.AccountName != "" {
			name := strings.ToUpper(strings.TrimSpace(body.Data.AccountName))
			s.resolved.put(cacheKey, name, time.Now())
			return name, "paystack", nil
		}
		// Say what really went wrong: "not found" only when Paystack says so.
		log.Printf("[PAYOUT] bank resolve for bank %s failed: HTTP %d: %s", sanitizeForLog(bankCode), res.StatusCode, sanitizeForLog(body.Message))
		return "", "", resolveError(res.StatusCode, body.Message)
	}
	if strings.EqualFold(os.Getenv("ENV"), "production") {
		return "", "", ErrBankLookupUnavailable
	}
	// Test mode: the account "belongs" to the user, except the mismatch test number.
	if accountNumber == testMismatchAccount {
		return "SOMEONE ELSE ENTERPRISES", "test", nil
	}
	return strings.ToUpper(payoutLegalName(user)), "test", nil
}

// resolveError turns a failed Paystack lookup into what the seller should
// read. Paystack answers 400/422 for an account it can't find, 429 when a
// limit is reached (test mode allows only 3 real-bank lookups a day), and 5xx
// when it or the bank is down.
func resolveError(status int, message string) error {
	switch {
	case status == http.StatusTooManyRequests && strings.Contains(strings.ToLower(message), "test mode"):
		return ErrBankLookupTestLimit
	case status == http.StatusTooManyRequests:
		return ErrBankLookupBusy
	case status >= 500, status == http.StatusUnauthorized, status == http.StatusForbidden:
		return ErrBankLookupUnavailable
	default:
		return ErrBankAccountNotFound
	}
}

func (s *PaymentService) hasLivePaystackKey() bool {
	key := s.paystackSecret
	return strings.HasPrefix(key, "sk_live_") || (strings.HasPrefix(key, "sk_test_") && !strings.Contains(key, "mock"))
}

func (s *PaymentService) paystackAPIURLOrDefault() string {
	if s.paystackAPIURL != "" {
		return s.paystackAPIURL
	}
	return "https://api.paystack.co"
}

// payoutAccountUsable reports whether payouts may go to this method.
func payoutAccountUsable(m *db.SavedPaymentMethod) bool {
	return m.Type == db.PaymentMethodTypeBank &&
		(m.NameMatchStatus == PayoutNameMatched || m.NameMatchStatus == PayoutNameApproved)
}

// PayoutAccountReview is a held payout account plus whose it is, for admins.
type PayoutAccountReview struct {
	Account   db.SavedPaymentMethod `json:"account"`
	UserEmail string                `json:"userEmail"`
	LegalName string                `json:"legalName"`
	// Business is the owner's business verification, if any.
	Business *db.BusinessVerification `json:"business,omitempty"`
}

// ListPayoutAccountsForReview returns accounts waiting for an admin decision.
func (s *PaymentService) ListPayoutAccountsForReview(ctx context.Context) []PayoutAccountReview {
	s.mu.RLock()
	var held []db.SavedPaymentMethod
	for _, methods := range s.paymentMethods {
		for _, m := range methods {
			if m.DeletedAt == nil && m.NameMatchStatus == PayoutNameReview {
				held = append(held, *m)
			}
		}
	}
	s.mu.RUnlock()
	out := make([]PayoutAccountReview, 0, len(held))
	for _, m := range held {
		review := PayoutAccountReview{Account: m}
		if u, err := s.authService.GetUserByID(ctx, m.UserID); err == nil {
			review.UserEmail = u.Email
			review.LegalName = payoutLegalName(u)
		}
		review.Business = s.BusinessForUser(m.UserID)
		out = append(out, review)
	}
	return out
}

// ReviewPayoutAccount records an admin's decision on a held account.
func (s *PaymentService) ReviewPayoutAccount(_ context.Context, adminID, methodID uuid.UUID, approve bool, reason string) (*db.SavedPaymentMethod, error) {
	reason = strings.TrimSpace(reason)
	if len(reason) < 5 {
		return nil, errors.New("a reason is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, methods := range s.paymentMethods {
		for _, m := range methods {
			if m.ID != methodID {
				continue
			}
			if m.UserID == adminID {
				return nil, ErrOwnPayoutAccount
			}
			if m.NameMatchStatus != PayoutNameReview {
				return nil, errors.New("this account isn't waiting for review")
			}
			if approve {
				m.NameMatchStatus = PayoutNameApproved
			} else {
				m.NameMatchStatus = PayoutNameRejected
			}
			m.NameMatchNote = fmt.Sprintf("%s by admin %s: %s", m.NameMatchStatus, adminID, reason)
			m.UpdatedAt = time.Now()
			logReason := strings.ReplaceAll(reason, "\n", "")
			logReason = strings.ReplaceAll(logReason, "\r", "")
			log.Printf("[PAYOUT] Admin %s %s payout account %s: %s", adminID, m.NameMatchStatus, m.ID, logReason)
			updated := *m
			if approve {
				s.events.emit(accountEvent(EventPayoutAccountApproved, m))
			} else {
				ev := accountEvent(EventPayoutAccountRejected, m)
				ev.Reason = reason
				s.events.emit(ev)
			}
			return &updated, nil
		}
	}
	return nil, ErrPayoutAccountNotFound
}

// PayoutAccountsForUser returns a user's bank payout accounts (for admins).
func (s *PaymentService) PayoutAccountsForUser(userID uuid.UUID) []db.SavedPaymentMethod {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []db.SavedPaymentMethod
	for _, m := range s.paymentMethods[userID] {
		if m.Type == db.PaymentMethodTypeBank && m.DeletedAt == nil {
			out = append(out, *m)
		}
	}
	return out
}

// nameStopWords are titles and filler ignored when comparing names.
var nameStopWords = map[string]bool{
	"MR": true, "MRS": true, "MS": true, "MISS": true, "DR": true, "CHIEF": true,
	"ALHAJI": true, "ALHAJA": true, "PROF": true, "ENGR": true, "BARR": true,
}

func nameTokens(name string) []string {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) {
			return unicode.ToUpper(r)
		}
		return ' '
	}, name)
	var tokens []string
	for _, t := range strings.Fields(cleaned) {
		if len(t) >= 2 && !nameStopWords[t] {
			tokens = append(tokens, t)
		}
	}
	return tokens
}

// NamesMatch compares a verified legal name with a bank account name,
// ignoring case, punctuation, titles and word order. It matches when at least
// two of the legal name's words appear in the account name (or the only word,
// for one-word names), so "ADEOLA FASHOLA" matches "Adeola Oluwaseun
// Fashola", but a business name like "CHIDI TECH ENTERPRISES" for "Chidi Obi"
// goes to review.
func NamesMatch(legalName, accountName string) bool {
	legal := nameTokens(legalName)
	account := map[string]bool{}
	for _, t := range nameTokens(accountName) {
		account[t] = true
	}
	if len(legal) == 0 || len(account) == 0 {
		return false
	}
	shared := 0
	for _, t := range legal {
		if account[t] {
			shared++
		}
	}
	if len(legal) == 1 {
		return shared == 1
	}
	return shared >= 2
}
