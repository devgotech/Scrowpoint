package services

import (
	"context"
	"sync"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type AdminSummaryDTO struct {
	OpenDisputesCount   int     `json:"openDisputesCount"`
	PendingKYCCount     int     `json:"pendingKycCount"`
	ActiveReportsCount  int     `json:"activeReportsCount"`
	TotalEscrowHeld     float64 `json:"totalEscrowHeld"`
	ActiveOrdersCount   int     `json:"activeOrdersCount"`
	SuspendedUsersCount int     `json:"suspendedUsersCount"`
	PlatformFeeEarned   float64 `json:"platformFeeEarned"`
	Currency            string  `json:"currency"`
}

type ModerationService struct {
	mu             sync.RWMutex
	reportsByID    map[uuid.UUID]*db.Report
	authService    *AuthService
	disputeService *DisputeService
	orderService   *OrderService
	kycService     *KYCService
	listingService *ListingService
	// Read by the admin metrics only (see admin_metrics.go); any may be nil.
	escrowService  *EscrowService
	paymentService *PaymentService
	supportService *SupportService
	events         *Events
	// accountActions: each customer account's suspensions and
	// reinstatements, oldest first (see admin_users.go).
	accountActions map[uuid.UUID][]*db.AccountAction
}

func NewModerationService(
	authService *AuthService,
	disputeService *DisputeService,
	orderService *OrderService,
	kycService *KYCService,
) *ModerationService {
	return &ModerationService{
		reportsByID:    make(map[uuid.UUID]*db.Report),
		accountActions: make(map[uuid.UUID][]*db.AccountAction),
		authService:    authService,
		disputeService: disputeService,
		orderService:   orderService,
		kycService:     kycService,
	}
}

func (s *ModerationService) GetAdminSummary(ctx context.Context) (*AdminSummaryDTO, error) {
	s.mu.RLock()
	activeReports := 0
	for _, r := range s.reportsByID {
		if r.Status == db.ReportStatusOpen {
			activeReports++
		}
	}
	s.mu.RUnlock()

	s.disputeService.Mu.RLock()
	openDisputes := 0
	for _, d := range s.disputeService.DisputesByID {
		if d.Status != db.DisputeStatusResolved {
			openDisputes++
		}
	}
	s.disputeService.Mu.RUnlock()

	s.orderService.Mu.RLock()
	var totalEscrow float64 = 0.0
	var platformFeeEarned float64 = 0.0
	activeOrders := 0
	for _, o := range s.orderService.OrdersByID {
		if o.EscrowState == db.EscrowStateFundsHeld ||
			o.EscrowState == db.EscrowStateInTransit ||
			o.EscrowState == db.EscrowStateInspectionPeriod ||
			o.EscrowState == db.EscrowStateDisputed ||
			o.EscrowState == db.EscrowStateCancelPending {
			totalEscrow += o.TotalAmount
			activeOrders++
		}
		if o.EscrowState == db.EscrowStateCompleted {
			platformFeeEarned += o.PlatformFee
		}
	}
	s.orderService.Mu.RUnlock()

	s.kycService.Mu.RLock()
	pendingKYC := 0
	for _, list := range s.kycService.Verifications {
		for _, v := range list {
			if v.Status == db.KYCPending || v.Status == db.KYCManualReviewRequired {
				pendingKYC++
			}
		}
	}
	s.kycService.Mu.RUnlock()

	s.authService.Mu.RLock()
	suspendedUsers := 0
	for _, u := range s.authService.UsersByID {
		if u.IsSuspended {
			suspendedUsers++
		}
	}
	s.authService.Mu.RUnlock()

	return &AdminSummaryDTO{
		OpenDisputesCount:   openDisputes,
		PendingKYCCount:     pendingKYC,
		ActiveReportsCount:  activeReports,
		TotalEscrowHeld:     totalEscrow,
		ActiveOrdersCount:   activeOrders,
		SuspendedUsersCount: suspendedUsers,
		PlatformFeeEarned:   platformFeeEarned,
		Currency:            "NGN",
	}, nil
}
