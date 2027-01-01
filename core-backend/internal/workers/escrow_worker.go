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
	// couriers books labels missed at payment and cancels labels of
	// refunded orders (D6); nil when couriers are off.
	couriers *services.CourierService
}

// SetCouriers runs the courier sweep with every check.
func (w *EscrowWorker) SetCouriers(c *services.CourierService) {
	w.mu.Lock()
	w.couriers = c
	w.mu.Unlock()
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
				w.ProcessShipDeadlines(ctx)
				w.ProcessCouriers(ctx)
				w.ProcessDeliveryAddresses(time.Now())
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

		// The seller and buyer are told by the order_released event (the
		// notifier sends the bell entries and emails), not here.
		_, err := w.escrowService.AutoReleaseFundsToSeller(
			ctx,
			order.id,
			fmt.Sprintf("Auto-released by background cron: 48-hour inspection window elapsed at %s with zero disputes filed.", now.Format(time.RFC3339)),
		)
		if err != nil {
			log.Printf("[CRON-ERROR] Failed to auto-release order %s: %v", order.id, err)
			continue
		}

		releasedCount++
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
	if n := w.disputeService.RemindEvidenceDue(now); n > 0 {
		log.Printf("[CRON-DISPUTE] Reminded %d buyers that their evidence window is closing", n)
	}
	evidence := w.disputeService.ExpireEvidenceWindows(ctx, now)
	returns := w.disputeService.ExpireReturnWindows(ctx, now)
	if evidence.Finalized > 0 {
		log.Printf("[CRON-DISPUTE] Sent %d disputes to the seller after the evidence window ended", evidence.Finalized)
	}
	return evidence.Finalized + evidence.Dismissed + returns
}

// ProcessCouriers runs the courier sweep: labels not booked at payment,
// bookings interrupted mid-call, and labels of orders refunded before pickup.
func (w *EscrowWorker) ProcessCouriers(ctx context.Context) services.CourierSweep {
	w.mu.Lock()
	couriers := w.couriers
	w.mu.Unlock()
	// Configured, not AcceptingNew: booked orders keep being swept (late bookings,
	// label cancels after refunds) while the admin's switch is off.
	if !couriers.Configured() {
		return services.CourierSweep{}
	}
	run := couriers.Sweep(ctx, time.Now())
	if run.Booked > 0 || run.Failed > 0 || run.Cancelled > 0 || run.Resolved > 0 {
		log.Printf("[CRON-COURIER] Booked %d, failed %d, settled %d interrupted, cancelled %d labels of refunded orders", run.Booked, run.Failed, run.Resolved, run.Cancelled)
	}
	return run
}

// ProcessDeliveryAddresses deletes buyers' delivery addresses (the seller's
// own courier) and sellers' return addresses once their order has been over
// for services.ShipToKeepAfterEnd, keeping any with a dispute or appeal still
// open. Only the count is logged, never an order or an address.
func (w *EscrowWorker) ProcessDeliveryAddresses(now time.Time) int {
	var caseOpen func(uuid.UUID) bool
	if w.disputeService != nil {
		caseOpen = w.disputeService.OrderCaseOpen
	}
	n := w.orderService.SweepShipTo(now, caseOpen)
	if n > 0 {
		log.Printf("[CRON-PRIVACY] Deleted %d delivery addresses of ended orders", n)
	}
	// Sellers' return addresses go on the same schedule.
	if w.disputeService != nil {
		if r := w.disputeService.SweepReturnAddresses(now); r > 0 {
			log.Printf("[CRON-PRIVACY] Deleted %d return addresses of ended orders", r)
			n += r
		}
	}
	return n
}

// ProcessShipDeadlines runs the ship-by timers (reminders, extensions not
// answered in 12 hours, the day-5 cancel and the refund 24 hours after a
// cancel). The escrow service does the work under the order lock.
func (w *EscrowWorker) ProcessShipDeadlines(ctx context.Context) services.ShipDeadlineRun {
	run := w.escrowService.ProcessShipDeadlines(ctx, time.Now())
	if run.AutoCancelled > 0 || run.Refunded > 0 {
		log.Printf("[CRON-SHIP-BY] Cancelled %d orders not sent in time; refunded %d after the 24-hour hold", run.AutoCancelled, run.Refunded)
	}
	return run
}
