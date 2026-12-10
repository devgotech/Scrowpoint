package services

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Business payout accounts. A seller can be paid into a bank account in the
// name of their business, the standard first-party rule: never a third
// party's account. The business is checked once with the Corporate Affairs
// Commission (CAC) through Smile ID's Business Verification, and the
// seller's verified ID name must be among the directors, proprietors or
// trustees CAC lists. When that can't be checked automatically (CAC down,
// the product not enabled, the seller not listed), an admin checks it on the
// CAC public search instead.

var (
	ErrBusinessNotVerified  = errors.New("verify your business before adding a business account")
	ErrBusinessNotFound     = errors.New("CAC has no business with that registration number and type; check both")
	ErrBusinessAlreadyDone  = errors.New("your business is already verified; contact support to change it")
	ErrBusinessInReview     = errors.New("your business is already waiting for review")
	ErrBusinessReviewMissed = errors.New("business verification not found")
)

// VerifyBusinessInput is what the seller submits.
type VerifyBusinessInput struct {
	BusinessType       string `json:"businessType"`
	RegistrationNumber string `json:"registrationNumber"`
	BusinessName       string `json:"businessName"`
}

// cacNumberPattern is a CAC registration number without its RC/BN/IT prefix
// (Smile ID's Nigeria BUSINESS_REGISTRATION format).
var cacNumberPattern = regexp.MustCompile(`^[A-Z0-9]{1,8}$`)

// normalizeCACNumber drops spaces and an "RC", "BN" or "IT" prefix:
// "RC 1234567" → "1234567".
func normalizeCACNumber(number string) string {
	return cacPrefix.ReplaceAllString(strings.ToUpper(strings.Join(strings.Fields(number), "")), "$1")
}

// cacPrefix is an "RC", "BN" or "IT" prefix, with an optional "NO" and
// separator, before the digits: "RC-1234567", "BN.NO:3456789".
var cacPrefix = regexp.MustCompile(`^(?:RC|BN|IT)(?:NO)?[.:\-]*(?:NO[.:\-]*)?([0-9])`)

// SmileIDBusinessResult is what Smile ID's Business Verification returns.
type SmileIDBusinessResult struct {
	JobID      string
	ResultCode string
	ResultText string
	LegalName  string
	People     []string
}

// Configured reports whether the client has Smile ID credentials.
func (c *SmileIDClient) Configured() bool {
	return c != nil && c.partnerID != "" && c.apiKey != ""
}

// BusinessVerification looks a Nigerian business up with CAC (Smile ID job
// type 7, the synchronous API).
func (c *SmileIDClient) BusinessVerification(ctx context.Context, userID uuid.UUID, businessType, number string) (*SmileIDBusinessResult, error) {
	if !c.Configured() {
		return nil, errors.New("Smile ID is not configured")
	}
	timestamp := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	jobID := "kyb-" + uuid.NewString()
	payload, err := json.Marshal(map[string]any{
		"partner_id":         c.partnerID,
		"timestamp":          timestamp,
		"signature":          c.signature(timestamp),
		"source_sdk":         "rest_api",
		"source_sdk_version": "1.0.0",
		"country":            "NG",
		"id_type":            "BUSINESS_REGISTRATION",
		"id_number":          number,
		"business_type":      businessType,
		"partner_params": map[string]any{
			"job_id":   jobID,
			"user_id":  userID.String(),
			"job_type": 7,
		},
	})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.apiBaseURL+"/v1/business_verification", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", smileIDUserAgent)
	res, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request Smile ID business verification: %w", err)
	}
	defer res.Body.Close()
	// The response can carry a base64 search certificate; allow for it.
	body, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return nil, fmt.Errorf("read Smile ID business verification: %w", err)
	}
	type person struct {
		Name string `json:"name"`
	}
	var response struct {
		SmileJobID         string `json:"SmileJobID"`
		ResultCode         string `json:"ResultCode"`
		ResultText         string `json:"ResultText"`
		Code               string `json:"code"`
		Error              string `json:"error"`
		CompanyInformation struct {
			LegalName string `json:"legal_name"`
		} `json:"company_information"`
		Directors        []person `json:"directors"`
		Proprietors      []person `json:"proprietors"`
		Trustees         []person `json:"trustees"`
		BeneficialOwners []struct {
			Name            string `json:"name"`
			ShareholderType string `json:"shareholder_type"`
		} `json:"beneficial_owners"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode Smile ID business verification (HTTP %d): %w", res.StatusCode, err)
	}
	out := &SmileIDBusinessResult{
		JobID:      response.SmileJobID,
		ResultCode: response.ResultCode,
		ResultText: response.ResultText,
		LegalName:  strings.TrimSpace(response.CompanyInformation.LegalName),
	}
	if out.ResultCode == "" && response.Code != "" {
		out.ResultCode, out.ResultText = response.Code, response.Error
	}
	add := func(name string) {
		if name = strings.TrimSpace(name); name != "" {
			out.People = append(out.People, name)
		}
	}
	for _, p := range response.Directors {
		add(p.Name)
	}
	for _, p := range response.Proprietors {
		add(p.Name)
	}
	for _, p := range response.Trustees {
		add(p.Name)
	}
	for _, p := range response.BeneficialOwners {
		if !strings.EqualFold(p.ShareholderType, "Corporate") {
			add(p.Name)
		}
	}
	if res.StatusCode != http.StatusOK && out.ResultCode == "" {
		return nil, fmt.Errorf("Smile ID business verification failed (HTTP %d)", res.StatusCode)
	}
	return out, nil
}

// Smile ID Business Verification result codes.
const (
	smileBusinessVerified = "1012"
	smileBusinessNotFound = "1013"
)

// testUnlistedCACNumber is a local-testing registration number whose check
// never lists the seller, to exercise the admin review path.
const testUnlistedCACNumber = "0000001"

// SetSmileID gives the payment service the Smile ID client used to check
// businesses with CAC.
func (s *PaymentService) SetSmileID(c *SmileIDClient) { s.smileID = c }

// BusinessForUser returns the seller's business verification, or nil.
func (s *PaymentService) BusinessForUser(userID uuid.UUID) *db.BusinessVerification {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if b := s.businesses[userID]; b != nil {
		snapshot := *b
		return &snapshot
	}
	return nil
}

// VerifyBusiness checks a seller's business with CAC. It returns the record
// saved: verified, or held for an admin when it couldn't be confirmed
// automatically. A number CAC doesn't know is an error, and nothing is saved.
func (s *PaymentService) VerifyBusiness(ctx context.Context, userID uuid.UUID, in VerifyBusinessInput) (*db.BusinessVerification, error) {
	user, err := s.authService.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user.KYCStatus != db.KYCApproved {
		return nil, ErrPayoutKYCRequired
	}
	if s.authService.PayoutRecoveryHold(userID) != nil {
		return nil, ErrPayoutRecoveryHold
	}
	businessType := strings.ToLower(strings.TrimSpace(in.BusinessType))
	switch businessType {
	case db.BusinessTypeBusinessName, db.BusinessTypeCompany, db.BusinessTypeTrustees:
	default:
		return nil, errors.New("choose the business type: business name, limited company or incorporated trustees")
	}
	number := normalizeCACNumber(in.RegistrationNumber)
	if !cacNumberPattern.MatchString(number) {
		return nil, errors.New("enter the CAC registration number, e.g. RC 1234567 or BN 3456789")
	}
	name := strings.Join(strings.Fields(in.BusinessName), " ")
	if len(name) < 3 || len(name) > 160 {
		return nil, errors.New("enter the business name as registered with CAC")
	}
	s.mu.RLock()
	if existing := s.businesses[userID]; existing != nil {
		status := existing.Status
		s.mu.RUnlock()
		switch status {
		case db.BusinessVerified:
			return nil, ErrBusinessAlreadyDone
		case db.BusinessReview:
			return nil, ErrBusinessInReview
		}
	} else {
		s.mu.RUnlock()
	}

	legalName := payoutLegalName(user)
	record := &db.BusinessVerification{
		ID:                 uuid.New(),
		UserID:             userID,
		BusinessType:       businessType,
		RegistrationNumber: number,
		BusinessName:       strings.ToUpper(name),
		Status:             db.BusinessReview,
	}
	switch {
	case s.smileID.Configured():
		res, err := s.smileID.BusinessVerification(ctx, userID, businessType, number)
		switch {
		case err != nil:
			log.Printf("[KYB] CAC check for user %s failed: %v", userID, err)
			record.Note = "Couldn't reach CAC through Smile ID; check the number on the CAC public search."
		case res.ResultCode == smileBusinessNotFound:
			return nil, ErrBusinessNotFound
		case res.ResultCode != smileBusinessVerified || res.LegalName == "":
			log.Printf("[KYB] CAC check for user %s: %s %s", userID, res.ResultCode, res.ResultText)
			record.SmileJobID = res.JobID
			record.Note = fmt.Sprintf("CAC couldn't be checked automatically (%s %s); check the number on the CAC public search.", res.ResultCode, res.ResultText)
		default:
			record.SmileJobID = res.JobID
			record.Source = "smile_id"
			record.BusinessName = strings.ToUpper(res.LegalName)
			record.People = res.People
			if listedAmong(legalName, res.People) {
				record.Status = db.BusinessVerified
			} else {
				record.Note = fmt.Sprintf("CAC doesn't list %q among the business's directors, proprietors or trustees (%s).",
					legalName, strings.Join(res.People, ", "))
			}
		}
	case !strings.EqualFold(os.Getenv("ENV"), "production"):
		// Local testing without Smile ID: verified as entered, except the
		// unlisted test number, which goes to review.
		record.Source = "test"
		record.People = []string{legalName}
		if number == testUnlistedCACNumber {
			record.People = []string{"SOMEONE ELSE"}
			record.Note = fmt.Sprintf("Test number: CAC doesn't list %q.", legalName)
		} else {
			record.Status = db.BusinessVerified
		}
	default:
		record.Note = "Smile ID isn't set up; check the number on the CAC public search."
	}

	now := time.Now()
	record.CreatedAt, record.UpdatedAt = now, now
	s.mu.Lock()
	if existing := s.businesses[userID]; existing != nil && existing.Status != db.BusinessRejected {
		s.mu.Unlock()
		return nil, ErrBusinessInReview
	}
	s.businesses[userID] = record
	saved := *record
	s.mu.Unlock()
	log.Printf("[KYB] Business %s for user %s: %s (%s)", saved.ID, userID, saved.Status, saved.Source)
	return &saved, nil
}

// listedAmong reports whether a verified legal name is one of CAC's people.
func listedAmong(legalName string, people []string) bool {
	for _, p := range people {
		if NamesMatch(legalName, p) {
			return true
		}
	}
	return false
}

// BusinessReview is a held business verification plus whose it is, for admins.
type BusinessReview struct {
	Business  db.BusinessVerification `json:"business"`
	UserEmail string                  `json:"userEmail"`
	LegalName string                  `json:"legalName"`
}

// ListBusinessesForReview returns business verifications waiting for an admin.
func (s *PaymentService) ListBusinessesForReview(ctx context.Context) []BusinessReview {
	s.mu.RLock()
	var held []db.BusinessVerification
	for _, b := range s.businesses {
		if b.Status == db.BusinessReview {
			held = append(held, *b)
		}
	}
	s.mu.RUnlock()
	out := make([]BusinessReview, 0, len(held))
	for _, b := range held {
		review := BusinessReview{Business: b}
		if u, err := s.authService.GetUserByID(ctx, b.UserID); err == nil {
			review.UserEmail = u.Email
			review.LegalName = payoutLegalName(u)
		}
		out = append(out, review)
	}
	return out
}

// ReviewBusiness records an admin's decision after checking CAC. Approving
// may correct the registered name to what CAC shows.
func (s *PaymentService) ReviewBusiness(_ context.Context, adminID, businessID uuid.UUID, approve bool, businessName, reason string) (*db.BusinessVerification, error) {
	reason = strings.TrimSpace(reason)
	if len(reason) < 5 {
		return nil, errors.New("a reason is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, b := range s.businesses {
		if b.ID != businessID {
			continue
		}
		if b.UserID == adminID {
			return nil, ErrOwnBusiness
		}
		if b.Status != db.BusinessReview {
			return nil, errors.New("this business isn't waiting for review")
		}
		if approve {
			b.Status = db.BusinessVerified
			b.Source = "admin"
			if name := strings.Join(strings.Fields(businessName), " "); len(name) >= 3 {
				b.BusinessName = strings.ToUpper(name)
			}
		} else {
			b.Status = db.BusinessRejected
		}
		reviewer := adminID
		b.ReviewedBy = &reviewer
		b.Note = fmt.Sprintf("%s by admin: %s", b.Status, strings.NewReplacer("\n", " ", "\r", " ").Replace(reason))
		b.UpdatedAt = time.Now()
		log.Printf("[KYB] Admin %s %s business %s", adminID, b.Status, b.ID)
		updated := *b
		return &updated, nil
	}
	return nil, ErrBusinessReviewMissed
}

// businessFormWords are legal-form words banks add, drop or shorten in
// account names ("LTD" for "LIMITED", "NIG" for "NIGERIA").
var businessFormWords = map[string]bool{
	"LTD": true, "LIMITED": true, "PLC": true, "CO": true, "COMPANY": true, "INC": true,
	"NIG": true, "NIGERIA": true, "NIGERIAN": true, "THE": true, "AND": true, "OF": true,
	"RC": true, "BN": true, "IT": true, "ENT": true,
}

func businessTokens(name string) []string {
	var out []string
	for _, t := range nameTokens(name) {
		if !businessFormWords[t] {
			out = append(out, t)
		}
	}
	return out
}

// BusinessNamesMatch compares a registered business name with a bank account
// name, ignoring case, punctuation and legal-form words: every word of the
// registered name must be in the account name ("CHIDI TECH ENTERPRISES" and
// "CHIDI TECH ENTERPRISES NIG LTD"), or, for an account name a bank cut
// short, every word of at least two of the account name's.
func BusinessNamesMatch(registered, account string) bool {
	reg, acc := businessTokens(registered), businessTokens(account)
	if len(reg) == 0 || len(acc) == 0 {
		return false
	}
	contains := func(set []string, words []string) bool {
		have := map[string]bool{}
		for _, w := range set {
			have[w] = true
		}
		for _, w := range words {
			if !have[w] {
				return false
			}
		}
		return true
	}
	if contains(acc, reg) {
		return true
	}
	return len(acc) >= 2 && contains(reg, acc)
}
