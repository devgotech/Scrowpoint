package workers

import (
	"context"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type EscrowWorker struct {
	orderService        *services.OrderService
	escrowService       *services.EscrowService
	disputeService      *services.DisputeService
	notificationService *services.NotificationService
	checkInterval       time.Duration
	stopChan            chan struct{}
	wg                  sync.WaitGroup
	mu                  sync.Mutex
	isRunning           bool
	persistenceHook     func(context.Context) error
}

func (w *EscrowWorker) SetPersistenceHook(hook func(context.Context) error) {
	w.mu.Lock()
	w.persistenceHook = hook
	w.mu.Unlock()
}

func NewEscrowWorker(
	orderService *services.OrderService,
	escrowService *services.EscrowService,
	disputeService *services.DisputeService,
	notificationService *services.NotificationService,
	checkInterval time.Duration,
) *EscrowWorker {
	if checkInterval <= 0 {
		checkInterval = 1 * time.Minute
	}

	return &EscrowWorker{
		orderService:        orderService,
		escrowService:       escrowService,
		disputeService:      disputeService,
		notificationService: notificationService,
		checkInterval:       checkInterval,
		stopChan:            make(chan struct{}),
	}
}

func (w *EscrowWorker) Start(ctx context.Context) {
	w.mu.Lock()
	if w.isRunning {
		w.mu.Unlock()
		return
	}
	w.isRunning = true
	w.stopChan = make(chan struct{})
	w.mu.Unlock()

	log.Printf("[CRON] Escrow Background Worker started (Interval: %v)", w.checkInterval)

	w.wg.Add(1)
	go func() {
		defer w.wg.Done()
		ticker := time.NewTicker(w.checkInterval)
		defer ticker.Stop()

		for {
			select {
			case <-ticker.C:
				w.orderService.SendInspectionReminders(time.Now())
				w.ProcessInspectionAutoReleases(ctx)
				w.ProcessDisputeDeadlines(ctx)
				w.mu.Lock()
				persist := w.persistenceHook
				w.mu.Unlock()
				if persist != nil {
					if err := persist(ctx); err != nil {
						log.Printf("[CRON-ERROR] Could not persist application state after escrow worker run: %v", err)
					}
				}
			case <-w.stopChan:
				log.Println("[CRON] Escrow Background Worker stopping gracefully...")
				return
			case <-ctx.Done():
				log.Println("[CRON] Escrow Background Worker context cancelled")
				return
			}
		}
	}()
}

func (w *EscrowWorker) Stop() {
	w.mu.Lock()
	if !w.isRunning {
		w.mu.Unlock()
		return
	}
	w.isRunning = false
	close(w.stopChan)
	w.mu.Unlock()

	w.wg.Wait()
	log.Println("[CRON] Escrow Background Worker stopped.")
}

func (w *EscrowWorker) ProcessInspectionAutoReleases(ctx context.Context) int {
	now := time.Now()
	releasedCount := 0

	// Copy what's needed while holding the lock: the orders themselves change
	// under it (ReleaseFundsToSeller, disputes), so they aren't read after.
	type expired struct {
		id        uuid.UUID
		expiresAt time.Time
	}
	w.orderService.Mu.RLock()
	var expiredOrders []expired
	for _, order := range w.orderService.OrdersByID {
		if order.DeletedAt != nil {
			continue
		}

		if order.EscrowState == db.EscrowStateInspectionPeriod &&
			order.InspectionExpiresAt != nil &&
			now.After(*order.InspectionExpiresAt) {
			expiredOrders = append(expiredOrders, expired{id: order.ID, expiresAt: *order.InspectionExpiresAt})
		}
	}
	w.orderService.Mu.RUnlock()

	for _, order := range expiredOrders {
		log.Printf("[CRON-AUTO-RELEASE] Processing Order %s (Expired at: %s)", order.id, order.expiresAt.Format(time.RFC3339))

		updatedOrder, err := w.escrowService.ReleaseFundsToSeller(
			ctx,
			order.id,
			false,
			fmt.Sprintf("Auto-released by background cron: 48-hour inspection window elapsed at %s with zero disputes filed.", now.Format(time.RFC3339)),
		)
		if err != nil {
			log.Printf("[CRON-ERROR] Failed to auto-release order %s: %v", order.id, err)
			continue
		}

		releasedCount++

		var sellerID uuid.UUID
		if updatedOrder.Listing != nil {
			sellerID = updatedOrder.Listing.SellerID
		}

		if sellerID != uuid.Nil {
			_, _ = w.notificationService.SendNotification(
				ctx,
				sellerID,
				db.NotificationChannelInApp,
				"ESCROW_AUTO_RELEASED_SELLER",
				"Funds Released: 48-Hour Inspection Window Elapsed",
				fmt.Sprintf("The 48-hour buyer inspection period has completed with zero defects reported. 100%% of your listed price, with any delivery fee (%.2f %s), has been released to your payout balance.", updatedOrder.SellerAmount(), updatedOrder.Currency),
				map[string]interface{}{
					"orderId":   updatedOrder.ID,
					"amount":    updatedOrder.SellerAmount(),
					"currency":  updatedOrder.Currency,
					"timestamp": now,
				},
			)
			_, _ = w.notificationService.SendNotification(
				ctx,
				sellerID,
				db.NotificationChannelEmail,
				"EMAIL_PAYOUT_AVAILABLE",
				"Escrow Payout Available",
				fmt.Sprintf("Your sale of %s is now complete and funds are available for withdrawal.", updatedOrder.ID.String()[:8]),
				nil,
			)
		}

		_, _ = w.notificationService.SendNotification(
			ctx,
			updatedOrder.BuyerID,
			db.NotificationChannelInApp,
			"ESCROW_AUTO_RELEASED_BUYER",
			"Transaction Completed",
			"The 48-hour device inspection period has concluded. Escrow protection is finalized. Thank you for trading safely on Scrowpoint.",
			map[string]interface{}{
				"orderId":   updatedOrder.ID,
				"timestamp": now,
			},
		)
	}

	if releasedCount > 0 {
		log.Printf("[CRON-SUCCESS] Auto-released %d orders from inspection window to completed", releasedCount)
	}

	return releasedCount
}

// ProcessDisputeDeadlines runs the buyer's dispute deadlines: the 24-hour
// evidence window (send the case to the seller, or dismiss it when there is
// no evidence) and the 72-hour return window. The dispute service does the
// work under its own lock; the worker never reads its maps directly.
func (w *EscrowWorker) ProcessDisputeDeadlines(ctx context.Context) int {
	now := time.Now()
	evidence := w.disputeService.ExpireEvidenceWindows(ctx, now)
	returns := w.disputeService.ExpireReturnWindows(ctx, now)
	if evidence.Finalized > 0 {
		log.Printf("[CRON-DISPUTE] Sent %d disputes to the seller after the evidence window ended", evidence.Finalized)
	}
	return evidence.Finalized + evidence.Dismissed + returns
}
