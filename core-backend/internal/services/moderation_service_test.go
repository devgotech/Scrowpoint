package services

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestSuspendUserAndAdminSummary(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	target, err := auth.SignUp(ctx, SignUpInput{
		Email: "moderation-user@example.com", Password: "test-pass-123", Name: "Target",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	kyc := NewKYCService(auth, NewSmileIDClient("", ""))
	service := NewModerationService(auth, disputes, orders, kyc)

	orders.OrdersByID[uuid.New()] = &db.Order{
		EscrowState: db.EscrowStateInspectionPeriod,
		TotalAmount: 250,
		PlatformFee: 10,
	}
	orders.OrdersByID[uuid.New()] = &db.Order{
		EscrowState: db.EscrowStateCompleted,
		PlatformFee: 5,
	}
	disputes.DisputesByID[uuid.New()] = &db.Dispute{Status: db.DisputeStatusSellerReview}
	disputes.DisputesByID[uuid.New()] = &db.Dispute{Status: db.DisputeStatusResolved}
	kyc.Verifications[target.ID] = []*db.UserVerification{
		{Status: db.KYCPending},
		{Status: db.KYCManualReviewRequired},
		{Status: db.KYCApproved},
	}
	if _, err := service.CreateReport(ctx, uuid.New(), CreateReportInput{
		TargetType: db.ReportTargetUser, TargetID: target.ID, Category: db.ReportOther, Reason: "Open report about this account",
	}); err != nil {
		t.Fatalf("CreateReport returned error: %v", err)
	}

	if err := service.SuspendUser(ctx, target.ID, uuid.New(), "Repeated fraud reports"); err != nil {
		t.Fatalf("SuspendUser returned error: %v", err)
	}
	if !target.IsSuspended {
		t.Fatal("SuspendUser did not suspend target")
	}

	summary, err := service.GetAdminSummary(ctx)
	if err != nil {
		t.Fatalf("GetAdminSummary returned error: %v", err)
	}
	if summary.OpenDisputesCount != 1 || summary.PendingKYCCount != 2 ||
		summary.ActiveReportsCount != 1 || summary.TotalEscrowHeld != 250 ||
		summary.ActiveOrdersCount != 1 || summary.SuspendedUsersCount != 1 ||
		summary.PlatformFeeEarned != 5 || summary.Currency != "NGN" {
		t.Errorf("unexpected admin summary: %+v", summary)
	}

	if err := service.SuspendUser(ctx, uuid.New(), uuid.New(), "not found"); err == nil {
		t.Fatal("SuspendUser accepted unknown user")
	}
}
