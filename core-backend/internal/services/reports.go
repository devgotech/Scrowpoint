package services

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// User reports: anyone signed in can report a listing or an account, and an
// admin reviews each report and acts on it (see the admin Reports page).

var (
	ErrReportCategory      = errors.New("choose what's wrong")
	ErrReportDetails       = errors.New("tell us what happened in at least 10 characters")
	ErrReportTargetMissing = errors.New("that listing, account or review doesn't exist")
	ErrReportSelf          = errors.New("you can't report yourself or your own listing")
	ErrReportStaff         = errors.New("staff accounts can't be reported here; contact support instead")
	ErrReportDuplicate     = errors.New("you've already reported this and our team hasn't finished looking at it")
	ErrReportLimit         = errors.New("you've sent a lot of reports today; please try again tomorrow or contact support")
	ErrReportNotFound      = errors.New("report not found")
	ErrReportClosed        = errors.New("this report has already been handled")
	ErrReportAction        = errors.New("that action doesn't fit this report")
	ErrReportNotes         = errors.New("write at least 10 characters about what you found; for a take-down or suspension the seller is emailed it")
)

const (
	minReportDetails   = 10
	maxReportDetails   = 1000
	reportsPerDayLimit = 10
)

var reportCategories = map[db.ReportCategory]bool{
	db.ReportStolen: true, db.ReportCounterfeit: true, db.ReportMisleading: true,
	db.ReportOffPlatform: true, db.ReportAbusive: true, db.ReportOther: true,
}

// CreateReportInput is a report from a signed-in user.
type CreateReportInput struct {
	TargetType db.ReportTargetType `json:"targetType"`
	TargetID   uuid.UUID           `json:"targetId"`
	Category   db.ReportCategory   `json:"category"`
	Reason     string              `json:"reason"`
}

// CreateReport records a report about a listing or an account. A listing
// report is also filed against its seller, so an admin sees every report
// about one person together.
func (s *ModerationService) CreateReport(ctx context.Context, reporterID uuid.UUID, in CreateReportInput) (*db.Report, error) {
	if !reportCategories[in.Category] {
		return nil, ErrReportCategory
	}
	reason := strings.TrimSpace(in.Reason)
	if n := len([]rune(reason)); n < minReportDetails {
		return nil, ErrReportDetails
	} else if n > maxReportDetails {
		reason = string([]rune(reason)[:maxReportDetails])
	}

	var targetUserID uuid.UUID
	switch in.TargetType {
	case db.ReportTargetListing:
		listing, ok := s.listingSnapshot(in.TargetID)
		if !ok {
			return nil, ErrReportTargetMissing
		}
		targetUserID = listing.SellerID
	case db.ReportTargetUser:
		targetUserID = in.TargetID
	case db.ReportTargetReview:
		// Filed against the buyer who wrote it.
		if s.orderService == nil {
			return nil, ErrReportTargetMissing
		}
		review, ok := s.orderService.reviewByID(in.TargetID)
		if !ok {
			return nil, ErrReportTargetMissing
		}
		targetUserID = review.BuyerID
	default:
		return nil, errors.New("targetType must be listing, user or review")
	}
	if targetUserID == reporterID {
		return nil, ErrReportSelf
	}

	s.authService.Mu.RLock()
	target, ok := s.authService.UsersByID[targetUserID]
	targetMissing := !ok || target.DeletedAt != nil
	targetStaff := ok && db.IsStaffRole(target.Role)
	s.authService.Mu.RUnlock()
	if targetMissing {
		return nil, ErrReportTargetMissing
	}
	if targetStaff {
		return nil, ErrReportStaff
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	today := 0
	for _, r := range s.reportsByID {
		if r.ReportedBy != reporterID {
			continue
		}
		if r.Status == db.ReportStatusOpen && r.TargetType == in.TargetType && r.TargetID == in.TargetID {
			return nil, ErrReportDuplicate
		}
		if now.Sub(r.CreatedAt) < 24*time.Hour {
			today++
		}
	}
	if today >= reportsPerDayLimit {
		return nil, ErrReportLimit
	}

	report := &db.Report{
		ID: uuid.New(), ReportedBy: reporterID, TargetType: in.TargetType, TargetID: in.TargetID,
		TargetUserID: targetUserID, Category: in.Category, Reason: reason,
		Status: db.ReportStatusOpen, CreatedAt: now, UpdatedAt: now,
	}
	s.reportsByID[report.ID] = report
	snapshot := *report
	return &snapshot, nil
}

// listingSnapshot copies a listing that hasn't been deleted.
func (s *ModerationService) listingSnapshot(id uuid.UUID) (db.Listing, bool) {
	if s.listingService == nil {
		return db.Listing{}, false
	}
	s.listingService.Mu.RLock()
	defer s.listingService.Mu.RUnlock()
	l, ok := s.listingService.ListingsByID[id]
	if !ok || l.DeletedAt != nil {
		return db.Listing{}, false
	}
	return *l, true
}

// AdminReportView is one report for the admin queue, with who sent it and
// what it's about.
type AdminReportView struct {
	db.Report
	ReporterName  string `json:"reporterName"`
	ReporterEmail string `json:"reporterEmail"`
	// TargetName is the account's name, or the listing's brand and model.
	TargetName string `json:"targetName"`
	// The reported account (the listing's seller for listing reports).
	TargetUserName      string `json:"targetUserName"`
	TargetUserEmail     string `json:"targetUserEmail"`
	TargetUserSuspended bool   `json:"targetUserSuspended"`
	// ListingStatus and ListingTakenDown describe a reported listing now.
	ListingStatus    db.ListingStatus `json:"listingStatus,omitempty"`
	ListingTakenDown bool             `json:"listingTakenDown,omitempty"`
	ListingPrice     float64          `json:"listingPrice,omitempty"`
	// Review is a reported review as it was written (comment and reply
	// included, even once hidden), and ReviewSellerName who it is about.
	Review           *db.Review `json:"review,omitempty"`
	ReviewSellerName string     `json:"reviewSellerName,omitempty"`
	// OpenReportsOnUser counts every open report about the same account.
	OpenReportsOnUser int    `json:"openReportsOnUser"`
	ReviewedByName    string `json:"reviewedByName,omitempty"`
}

// ReportCounts are the queue's totals by status.
type ReportCounts struct {
	Open      int `json:"open"`
	Reviewed  int `json:"reviewed"`
	Dismissed int `json:"dismissed"`
}

// ListReportsForAdmin returns reports with the given status ("" for all):
// open ones oldest first (first come, first served), closed ones newest first.
func (s *ModerationService) ListReportsForAdmin(_ context.Context, status string, page, limit int) ([]AdminReportView, int, ReportCounts) {
	s.mu.RLock()
	var counts ReportCounts
	openOnUser := map[uuid.UUID]int{}
	list := make([]db.Report, 0, len(s.reportsByID))
	for _, r := range s.reportsByID {
		switch r.Status {
		case db.ReportStatusOpen:
			counts.Open++
			openOnUser[r.TargetUserID]++
		case db.ReportStatusReviewed:
			counts.Reviewed++
		case db.ReportStatusDismissed:
			counts.Dismissed++
		}
		if status == "" || string(r.Status) == status {
			list = append(list, *r)
		}
	}
	s.mu.RUnlock()

	sort.Slice(list, func(i, j int) bool {
		if status == string(db.ReportStatusOpen) {
			return list[i].CreatedAt.Before(list[j].CreatedAt)
		}
		return list[i].CreatedAt.After(list[j].CreatedAt)
	})
	total := len(list)
	if limit < 1 || limit > 100 {
		limit = 25
	}
	if page < 1 {
		page = 1
	}
	start := min((page-1)*limit, total)
	end := min(start+limit, total)
	list = list[start:end]

	views := make([]AdminReportView, len(list))
	listings := map[uuid.UUID]db.Listing{}
	for i, r := range list {
		views[i] = AdminReportView{Report: r, OpenReportsOnUser: openOnUser[r.TargetUserID]}
		if r.TargetType == db.ReportTargetListing {
			if l, ok := s.anyListingSnapshot(r.TargetID); ok {
				listings[r.TargetID] = l
			}
		}
		if r.TargetType == db.ReportTargetReview && s.orderService != nil {
			if review, ok := s.orderService.reviewByID(r.TargetID); ok {
				views[i].Review = &review
			}
		}
	}

	s.authService.Mu.RLock()
	defer s.authService.Mu.RUnlock()
	for i := range views {
		v := &views[i]
		if u, ok := s.authService.UsersByID[v.ReportedBy]; ok {
			v.ReporterName, v.ReporterEmail = u.Name, u.Email
		}
		if u, ok := s.authService.UsersByID[v.TargetUserID]; ok {
			v.TargetUserName, v.TargetUserEmail, v.TargetUserSuspended = u.Name, u.Email, u.IsSuspended
		}
		if v.ReviewedBy != nil {
			if u, ok := s.authService.UsersByID[*v.ReviewedBy]; ok {
				v.ReviewedByName = u.Name
			}
		}
		if v.Review != nil {
			if u, ok := s.authService.UsersByID[v.Review.SellerID]; ok {
				v.ReviewSellerName = u.Name
			}
			v.TargetName = "Review by " + v.TargetUserName
		} else if l, ok := listings[v.TargetID]; ok {
			v.TargetName = strings.TrimSpace(l.Brand + " " + l.Model)
			v.ListingStatus, v.ListingTakenDown, v.ListingPrice = l.Status, l.TakenDownAt != nil, l.Price
		} else {
			v.TargetName = v.TargetUserName
		}
	}
	return views, total, counts
}

// anyListingSnapshot copies a listing, deleted or not.
func (s *ModerationService) anyListingSnapshot(id uuid.UUID) (db.Listing, bool) {
	if s.listingService == nil {
		return db.Listing{}, false
	}
	s.listingService.Mu.RLock()
	defer s.listingService.Mu.RUnlock()
	l, ok := s.listingService.ListingsByID[id]
	if !ok {
		return db.Listing{}, false
	}
	return *l, true
}

// ReportAction is what an admin does about a report.
type ReportAction string

const (
	ReportActionDismiss       ReportAction = "dismiss"        // nothing wrong found
	ReportActionRemoveListing ReportAction = "remove_listing" // take the listing down (listing reports)
	ReportActionSuspendUser   ReportAction = "suspend_user"   // suspend the reported account
	ReportActionResolve       ReportAction = "resolve"        // handled another way
	ReportActionHideReview    ReportAction = "hide_review"    // hide a review's words (review reports)
)

// ResolveReportInput is an admin's decision. Notes explain it; for a
// take-down or suspension they are emailed to the seller as the reason.
type ResolveReportInput struct {
	Action ReportAction `json:"action"`
	Notes  string       `json:"notes"`
}

// ResolveReportResult is the decided report and how many other open reports
// it closed with it.
type ResolveReportResult struct {
	Report       *db.Report `json:"report"`
	AlsoResolved int        `json:"alsoResolved"`
}

// ResolveReport acts on a report. Taking a listing down closes every open
// report about that listing; suspending an account closes every open report
// about that account and its listings. Each reporter is told their report
// was reviewed, never what was done.
func (s *ModerationService) ResolveReport(ctx context.Context, adminID, reportID uuid.UUID, in ResolveReportInput) (*ResolveReportResult, error) {
	notes := strings.TrimSpace(in.Notes)
	if len([]rune(notes)) < minActionReason {
		return nil, ErrReportNotes
	}

	s.mu.RLock()
	r, ok := s.reportsByID[reportID]
	var report db.Report
	if ok {
		report = *r
	}
	s.mu.RUnlock()
	if !ok {
		return nil, ErrReportNotFound
	}
	if report.ReportedBy == adminID || report.TargetUserID == adminID {
		return nil, ErrOwnReport
	}
	if report.Status != db.ReportStatusOpen {
		return nil, ErrReportClosed
	}

	status, outcome := db.ReportStatusReviewed, db.ReportOutcomeResolved
	sameTarget := func(o *db.Report) bool { return o.ID == report.ID }
	switch in.Action {
	case ReportActionDismiss:
		status, outcome = db.ReportStatusDismissed, db.ReportOutcomeDismissed
	case ReportActionResolve:
	case ReportActionRemoveListing:
		if report.TargetType != db.ReportTargetListing || s.listingService == nil {
			return nil, ErrReportAction
		}
		listing, err := s.listingService.TakeDownListing(ctx, report.TargetID, notes)
		if err != nil {
			return nil, err
		}
		outcome = db.ReportOutcomeListingRemoved
		sameTarget = func(o *db.Report) bool {
			return o.TargetType == db.ReportTargetListing && o.TargetID == report.TargetID
		}
		s.events.emit(Event{Kind: EventListingTakenDown, UserID: listing.SellerID, Reason: notes,
			Item: strings.TrimSpace(listing.Brand + " " + listing.Model)})
	case ReportActionHideReview:
		if report.TargetType != db.ReportTargetReview || s.orderService == nil {
			return nil, ErrReportAction
		}
		if _, err := s.orderService.HideReview(report.TargetID, adminID, notes); err != nil {
			return nil, err
		}
		outcome = db.ReportOutcomeReviewHidden
		sameTarget = func(o *db.Report) bool {
			return o.TargetType == db.ReportTargetReview && o.TargetID == report.TargetID
		}
	case ReportActionSuspendUser:
		if _, err := s.SuspendUserForAdmin(ctx, report.TargetUserID, adminID, notes); err != nil && !errors.Is(err, ErrAccountAlready) {
			return nil, err
		}
		outcome = db.ReportOutcomeUserSuspended
		sameTarget = func(o *db.Report) bool { return o.TargetUserID == report.TargetUserID }
	default:
		return nil, ErrReportAction
	}

	now := time.Now()
	reporters := map[uuid.UUID]bool{}
	result := &ResolveReportResult{}
	s.mu.Lock()
	for _, o := range s.reportsByID {
		if o.Status != db.ReportStatusOpen || !sameTarget(o) {
			continue
		}
		o.Status, o.Outcome, o.ResolutionNotes = status, outcome, notes
		o.ReviewedBy, o.ReviewedAt, o.UpdatedAt = &adminID, &now, now
		reporters[o.ReportedBy] = true
		if o.ID == report.ID {
			decided := *o
			result.Report = &decided
		} else {
			result.AlsoResolved++
		}
	}
	s.mu.Unlock()
	if result.Report == nil {
		// Another admin closed it while this one was acting.
		return nil, ErrReportClosed
	}

	for reporter := range reporters {
		s.events.emit(Event{Kind: EventReportReviewed, UserID: reporter})
	}
	return result, nil
}
