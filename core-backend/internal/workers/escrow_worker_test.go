package workers

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func newWorkerServices() (*services.OrderService, *services.EscrowService, *services.DisputeService, *services.NotificationService) {
	authService := services.NewAuthService()
	listingService := services.NewListingService(authService)
	orderService := services.NewOrderService(listingService, authService)
	escrowService := services.NewEscrowService(orderService, authService)
	disputeService := services.NewDisputeService(orderService, escrowService, authService)
	notificationService := services.NewNotificationService()
	return orderService, escrowService, disputeService, notificationService
}

func TestProcessInspectionAutoReleasesOnlyExpiredInspectionOrders(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	ctx := context.Background()

	sellerID := uuid.New()
	buyerID := uuid.New()
	expiredOrder := &db.Order{
		ID:                  uuid.New(),
		BuyerID:             buyerID,
		EscrowState:         db.EscrowStateInspectionPeriod,
		ItemPrice:           100,
		Currency:            "NGN",
		InspectionExpiresAt: timePtr(time.Now().Add(-time.Minute)),
		Listing:             &db.Listing{SellerID: sellerID},
	}
	notExpiredOrder := &db.Order{
		ID:                  uuid.New(),
		EscrowState:         db.EscrowStateInspectionPeriod,
		ItemPrice:           50,
		Currency:            "NGN",
		InspectionExpiresAt: timePtr(time.Now().Add(time.Hour)),
	}
	orderService.OrdersByID[expiredOrder.ID] = expiredOrder
	orderService.OrdersByID[notExpiredOrder.ID] = notExpiredOrder
	if _, err := escrowService.AppendLedgerEntry(ctx, expiredOrder.ID, db.EscrowTxDeposit, 100, "NGN", nil, nil, "deposit-expired", "test"); err != nil {
		t.Fatalf("AppendLedgerEntry returned error: %v", err)
	}

	var released []services.Event
	events := services.NewEvents()
	events.Listen(func(ev services.Event) { released = append(released, ev) })
	escrowService.SetEvents(events)

	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Second)
	if got := worker.ProcessInspectionAutoReleases(ctx); got != 1 {
		t.Fatalf("released count = %d, want 1", got)
	}
	if expiredOrder.EscrowState != db.EscrowStateCompleted || expiredOrder.CompletedAt == nil {
		t.Errorf("expired order was not completed: %+v", expiredOrder)
	}
	if notExpiredOrder.EscrowState != db.EscrowStateInspectionPeriod {
		t.Errorf("unexpired order changed state: %q", notExpiredOrder.EscrowState)
	}
	sellerNotifications, err := notifications.ListNotifications(ctx, sellerID, false)
	if err != nil {
		t.Fatalf("ListNotifications(seller) returned error: %v", err)
	}
	buyerNotifications, err := notifications.ListNotifications(ctx, buyerID, false)
	if err != nil {
		t.Fatalf("ListNotifications(buyer) returned error: %v", err)
	}
	// The worker adds no bell entries itself: the order_released event, which
	// the notifier turns into one entry per side, is the only notice.
	if len(released) != 1 || released[0].Kind != services.EventOrderReleased || !released[0].Automatic {
		t.Errorf("events = %+v, want one automatic order_released", released)
	}
	if len(sellerNotifications) != 0 || len(buyerNotifications) != 0 {
		t.Errorf("unexpected auto-release notifications: seller=%d buyer=%d", len(sellerNotifications), len(buyerNotifications))
	}
}

func TestProcessDisputeDeadlinesDismissesMissingEvidence(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	ctx := context.Background()

	orderID := uuid.New()
	order := &db.Order{
		ID:          orderID,
		BuyerID:     uuid.New(),
		EscrowState: db.EscrowStateDisputed,
		ItemPrice:   100,
		Currency:    "NGN",
	}
	orderService.OrdersByID[orderID] = order
	if _, err := escrowService.AppendLedgerEntry(ctx, orderID, db.EscrowTxDeposit, 100, "NGN", nil, nil, "deposit-dispute", "test"); err != nil {
		t.Fatalf("AppendLedgerEntry returned error: %v", err)
	}

	dispute := &db.Dispute{
		ID:               uuid.New(),
		OrderID:          orderID,
		Status:           db.DisputeStatusEvidenceCollection,
		EvidenceDeadline: timePtr(time.Now().Add(-time.Minute)),
	}
	disputeService.DisputesByID[dispute.ID] = dispute
	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Second)

	if got := worker.ProcessDisputeDeadlines(ctx); got != 1 {
		t.Fatalf("processed count = %d, want 1", got)
	}
	if dispute.Status != db.DisputeStatusResolved || dispute.MediationOutcome == nil ||
		*dispute.MediationOutcome != db.MediationOutcomeReleaseToSeller {
		t.Errorf("expired empty-evidence dispute not resolved for seller: %+v", dispute)
	}
	if order.EscrowState != db.EscrowStateReleasedManual {
		t.Errorf("order escrow state = %q, want %q", order.EscrowState, db.EscrowStateReleasedManual)
	}
}

func TestNewEscrowWorkerUsesFallbackInterval(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, 0)
	if worker.checkInterval != time.Minute {
		t.Errorf("check interval = %v, want %v", worker.checkInterval, time.Minute)
	}
}

func TestEscrowWorkerStartAndStopAreIdempotent(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Hour)

	worker.Start(context.Background())
	worker.Start(context.Background())
	worker.Stop()
	worker.Stop()

	worker.Start(context.Background())
	worker.Stop()
	if worker.isRunning {
		t.Fatal("worker remains running after Stop")
	}
}

func TestProcessDisputeDeadlinesReleasesExpiredReturnAndFinalizesEvidenceCases(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	ctx := context.Background()

	orderID := uuid.New()
	order := &db.Order{
		ID: orderID, BuyerID: uuid.New(), ItemPrice: 100, Currency: "NGN",
		EscrowState: db.EscrowStateDisputed,
	}
	orderService.OrdersByID[orderID] = order
	if _, err := escrowService.AppendLedgerEntry(ctx, orderID, db.EscrowTxDeposit, 100, "NGN", nil, nil, "return-deposit", "test"); err != nil {
		t.Fatalf("AppendLedgerEntry returned error: %v", err)
	}

	expiredReturn := &db.Dispute{
		ID: uuid.New(), OrderID: orderID, Status: db.DisputeStatusAdminMediation,
		ReturnDeadline: timePtr(time.Now().Add(-time.Minute)),
	}
	withEvidence := &db.Dispute{
		ID: uuid.New(), OrderID: uuid.New(), Status: db.DisputeStatusEvidenceCollection,
		EvidenceDeadline: timePtr(time.Now().Add(-time.Minute)),
	}
	disputeService.DisputesByID[expiredReturn.ID] = expiredReturn
	disputeService.DisputesByID[withEvidence.ID] = withEvidence
	disputeService.EvidenceByDsp[withEvidence.ID] = []db.DisputeEvidence{{ID: uuid.New(), DisputeID: withEvidence.ID}}

	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Second)
	if got := worker.ProcessDisputeDeadlines(ctx); got != 2 {
		t.Fatalf("processed count = %d, want 2", got)
	}
	if expiredReturn.Status != db.DisputeStatusResolved || order.EscrowState != db.EscrowStateReleasedManual {
		t.Fatalf("expired return was not resolved and released: dispute=%+v order=%+v", expiredReturn, order)
	}
	// Evidence uploaded but never submitted: the deadline submits it for
	// the buyer, so the case doesn't sit in evidence collection forever.
	if withEvidence.Status != db.DisputeStatusSellerReview || withEvidence.SellerResponseDeadline == nil {
		t.Fatalf("dispute with uploaded evidence was not sent to the seller: %+v", withEvidence)
	}
	if got := worker.ProcessDisputeDeadlines(ctx); got != 0 {
		t.Fatalf("second run processed %d, want 0", got)
	}
}

// TestProcessDisputeDeadlinesRacesWithEvidence runs the worker while the buyer
// adds evidence. With -race it fails if the worker reads the dispute
// service's maps or disputes without its lock.
func TestProcessDisputeDeadlinesRacesWithEvidence(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	ctx := context.Background()
	buyerID := uuid.New()
	orderID := uuid.New()
	orderService.OrdersByID[orderID] = &db.Order{ID: orderID, BuyerID: buyerID, EscrowState: db.EscrowStateInspectionPeriod, Currency: "NGN"}
	dispute, err := disputeService.OpenDispute(ctx, buyerID, services.OpenDisputeInput{OrderID: orderID, IssueType: "dead_on_arrival"})
	if err != nil {
		t.Fatal(err)
	}
	// Due now, so the worker acts on it while evidence comes in.
	disputeService.Mu.Lock()
	disputeService.DisputesByID[dispute.ID].EvidenceDeadline = timePtr(time.Now().Add(-time.Minute))
	disputeService.Mu.Unlock()

	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Second)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 50; i++ {
			key := "dispute_evidence/" + buyerID.String() + "/" + uuid.NewString() + ".mp4"
			_, _ = disputeService.SubmitEvidence(ctx, dispute.ID, buyerID, services.SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: key})
		}
	}()
	for i := 0; i < 50; i++ {
		worker.ProcessDisputeDeadlines(ctx)
	}
	<-done
	worker.ProcessDisputeDeadlines(ctx)

	got, err := disputeService.GetDisputeByID(ctx, dispute.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Either the first video arrived before a run (sent to the seller) or
	// a run found none (dismissed); never stuck collecting evidence.
	if got.Status != db.DisputeStatusSellerReview && got.Status != db.DisputeStatusResolved {
		t.Fatalf("dispute is %s after its deadline, want seller review or resolved", got.Status)
	}
}

func timePtr(value time.Time) *time.Time {
	return &value
}

func TestWorkerStartsTheCancelForAnOrderNotSentByDay5(t *testing.T) {
	orderService, escrowService, disputeService, notifications := newWorkerServices()
	shipBy := time.Now().Add(-services.ShipCancelAutoAfter - time.Minute)
	late := &db.Order{ID: uuid.New(), BuyerID: uuid.New(), EscrowState: db.EscrowStateFundsHeld, ItemPrice: 100, Currency: "NGN",
		ShipBy: &shipBy, Listing: &db.Listing{SellerID: uuid.New()}}
	orderService.OrdersByID[late.ID] = late
	worker := NewEscrowWorker(orderService, escrowService, disputeService, notifications, time.Second)
	if run := worker.ProcessShipDeadlines(context.Background()); run.AutoCancelled != 1 {
		t.Fatalf("run = %+v, want one cancel started", run)
	}
	if late.EscrowState != db.EscrowStateCancelPending || late.ShipCancel == nil || !late.ShipCancel.Automatic {
		t.Fatalf("order = %s %+v", late.EscrowState, late.ShipCancel)
	}
}
