package services

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type PersistentServices struct {
	Auth          *AuthService
	Listings      *ListingService
	Orders        *OrderService
	Escrow        *EscrowService
	Payments      *PaymentService
	Disputes      *DisputeService
	KYC           *KYCService
	Moderation    *ModerationService
	Notifications *NotificationService
	Waitlist      *WaitlistService
	Support       *SupportService
	// EmailLog is optional (nil in tests that don't need it).
	EmailLog *EmailLog
	// Rewards is optional too: the fee credit ledger.
	Rewards *RewardService
	// MediaJobs is optional too: videos waiting for the media service.
	MediaJobs *MediaJobQueue
	// Couriers is optional too: pickup and delivery addresses and courier
	// webhooks already applied (D6).
	Couriers *CourierService
}

type authState struct {
	UsersByID           map[uuid.UUID]*db.User
	Sessions            map[uuid.UUID]*Session
	UserSessions        map[uuid.UUID][]uuid.UUID
	TokensByValue       map[string]*VerificationToken
	MediatorInvitations map[string]*MediatorInvitation
	GoogleAccounts      map[string]uuid.UUID
	GoogleEmails        map[string]string
	TwoFactor           map[uuid.UUID]*TwoFactorState
	FacebookAccounts    map[string]uuid.UUID
	Recoveries          map[uuid.UUID]*AccountRecovery
	// PasswordHashes is stored separately because db.User hides its hash from
	// JSON so it never leaks into API responses. Without it, nobody could sign
	// in with a password after a restart or redeploy.
	PasswordHashes map[uuid.UUID]string
}

type listingState struct {
	ListingsByID   map[uuid.UUID]*db.Listing
	DraftsBySeller map[uuid.UUID]*db.Listing
	MediaByListing map[uuid.UUID][]*db.ListingMedia
	SavedListings  map[uuid.UUID]map[uuid.UUID]time.Time
	// ImeiPhotos are the listings' private IMEI photo keys, kept apart from
	// the listings so no response carries them.
	ImeiPhotos map[uuid.UUID]string `json:",omitempty"`
}

type orderState struct {
	OrdersByID      map[uuid.UUID]*db.Order
	OrdersByBuyer   map[uuid.UUID][]uuid.UUID
	OrdersBySeller  map[uuid.UUID][]uuid.UUID
	MessagesByOrder map[string][]*db.OrderChatMessage
	Reviews         map[uuid.UUID]*db.Review `json:",omitempty"`
	// Strikes are sellers' cancelled paid orders (seller_cancel.go).
	Strikes map[uuid.UUID][]*db.SellerStrike `json:",omitempty"`
	// CancelRequests are mutual cancel requests, by order (mutual_cancel.go).
	CancelRequests map[uuid.UUID][]*db.CancelRequest `json:",omitempty"`
	// ShipTo is the buyer's delivery address for the seller's own courier,
	// by order (ship_to.go); deleted after the order ends.
	ShipTo map[uuid.UUID]*db.CourierAddress `json:",omitempty"`
}

type paymentState struct {
	Payments       map[string]*db.Payment
	PaymentMethods map[uuid.UUID][]*db.SavedPaymentMethod
	Payouts        map[uuid.UUID][]*db.Payout
	Refunds        map[uuid.UUID]*db.Refund
	// RecipientCodes are Paystack transfer recipients by payout account, and
	// PayoutRecipients the recipient each payout last used. Both are hidden
	// from JSON on the records themselves.
	RecipientCodes   map[uuid.UUID]string
	PayoutRecipients map[uuid.UUID]string
	// Businesses are sellers' CAC-verified businesses, by user.
	Businesses map[uuid.UUID]*db.BusinessVerification `json:",omitempty"`
	// ReturnCosts are return delivery costs sellers owe buyers (D4).
	ReturnCosts map[uuid.UUID]*db.ReturnCost `json:",omitempty"`
	// CourierRecharges are courier costs charged to sellers after at-fault
	// refunds (courier_recharge.go).
	CourierRecharges map[uuid.UUID]*db.CourierRecharge `json:",omitempty"`
}

type disputeState struct {
	DisputesByID  map[uuid.UUID]*db.Dispute
	EvidenceByDsp map[uuid.UUID][]db.DisputeEvidence
	AppealsByDsp  map[uuid.UUID]*db.Appeal
	Timelines     map[uuid.UUID][]DisputeTimelineItem
	// ReturnAddresses are sellers' return addresses, by dispute
	// (dispute_return_address.go); deleted after the order ends.
	ReturnAddresses map[uuid.UUID]*ReturnAddress `json:",omitempty"`
}

type kycState struct {
	Verifications map[uuid.UUID][]*db.UserVerification
	ActiveJobMap  map[string]uuid.UUID
}

// waitlistState is the saved waitlist. Snapshots from earlier versions also
// hold ClaimedCount and RecentFeed (made-up numbers); they are ignored.
type waitlistState struct {
	EntriesByID map[uuid.UUID]*db.WaitlistEntry
	TotalSlots  int
}

type supportState struct {
	TicketsByNumber   map[string]*db.SupportTicket
	TicketsBySession  map[string]*db.SupportTicket
	MessagesBySession map[string][]*db.SupportMessage
	TicketSeq         int
}

func (s PersistentServices) Export() (map[string][]byte, error) {
	states := make(map[string][]byte, 11)
	collect := func(name string, value any) error {
		payload, err := json.Marshal(value)
		if err != nil {
			return fmt.Errorf("encode %s service state: %w", name, err)
		}
		states[name] = payload
		return nil
	}

	s.Auth.Mu.RLock()
	passwordHashes := make(map[uuid.UUID]string, len(s.Auth.UsersByID))
	for id, user := range s.Auth.UsersByID {
		if user.PasswordHash != "" {
			passwordHashes[id] = user.PasswordHash
		}
	}
	err := collect("auth", authState{
		UsersByID:           s.Auth.UsersByID,
		Sessions:            s.Auth.Sessions,
		UserSessions:        s.Auth.UserSessions,
		TokensByValue:       s.Auth.TokensByValue,
		MediatorInvitations: s.Auth.MediatorInvitations,
		GoogleAccounts:      s.Auth.GoogleAccounts,
		GoogleEmails:        s.Auth.GoogleEmails,
		TwoFactor:           s.Auth.TwoFactor,
		FacebookAccounts:    s.Auth.FacebookAccounts,
		Recoveries:          s.Auth.Recoveries,
		PasswordHashes:      passwordHashes,
	})
	s.Auth.Mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Listings.Mu.RLock()
	listingCopies := make(map[uuid.UUID]*db.Listing, len(s.Listings.ListingsByID))
	for id, listing := range s.Listings.ListingsByID {
		copyListing := *listing
		copyListing.Media = nil
		copyListing.Seller = nil
		listingCopies[id] = &copyListing
	}
	err = collect("listings", listingState{listingCopies, s.Listings.DraftsBySeller, s.Listings.MediaByListing, s.Listings.SavedListings,
		s.Listings.imeiPhotosCopyLocked()})
	s.Listings.Mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Orders.Mu.RLock()
	orderCopies := make(map[uuid.UUID]*db.Order, len(s.Orders.OrdersByID))
	for id, order := range s.Orders.OrdersByID {
		copyOrder := *order
		copyOrder.Listing = nil
		copyOrder.Buyer = nil
		orderCopies[id] = &copyOrder
	}
	err = collect("orders", orderState{orderCopies, s.Orders.OrdersByBuyer, s.Orders.OrdersBySeller, s.Orders.MessagesByOrder, s.Orders.Reviews, s.Orders.Strikes, s.Orders.CancelRequests, s.Orders.shipTo})
	s.Orders.Mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Escrow.mu.RLock()
	err = collect("escrow", s.Escrow.ledger)
	s.Escrow.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Payments.mu.RLock()
	payoutRecipients := map[uuid.UUID]string{}
	for _, list := range s.Payments.payouts {
		for _, p := range list {
			if p.RecipientCode != "" {
				payoutRecipients[p.ID] = p.RecipientCode
			}
		}
	}
	err = collect("payments", paymentState{s.Payments.payments, s.Payments.paymentMethods, s.Payments.payouts,
		s.Payments.refunds, s.Payments.recipientCodes, payoutRecipients, s.Payments.businesses, s.Payments.returnCosts, s.Payments.courierRecharges})
	s.Payments.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Disputes.Mu.RLock()
	err = collect("disputes", disputeState{s.Disputes.DisputesByID, s.Disputes.EvidenceByDsp, s.Disputes.AppealsByDsp, s.Disputes.Timelines, s.Disputes.returnAddr})
	s.Disputes.Mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.KYC.Mu.RLock()
	err = collect("kyc", kycState{s.KYC.Verifications, s.KYC.activeJobMap})
	s.KYC.Mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Moderation.mu.RLock()
	err = collect("moderation", s.Moderation.reportsByID)
	if err == nil {
		err = collect("account_actions", s.Moderation.accountActions)
	}
	s.Moderation.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Notifications.mu.RLock()
	err = collect("notifications", s.Notifications.notifications)
	s.Notifications.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Waitlist.mu.RLock()
	err = collect("waitlist", waitlistState{s.Waitlist.entriesByID, s.Waitlist.totalSlots})
	s.Waitlist.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	s.Support.mu.RLock()
	err = collect("support", supportState{s.Support.ticketsByNumber, s.Support.ticketsBySession, s.Support.messagesBySession, s.Support.ticketSeq})
	s.Support.mu.RUnlock()
	if err != nil {
		return nil, err
	}

	if s.EmailLog != nil {
		if err := collect("email_log", s.EmailLog.exportState()); err != nil {
			return nil, err
		}
	}
	if s.MediaJobs != nil {
		if err := collect("media_jobs", s.MediaJobs.exportState()); err != nil {
			return nil, err
		}
	}
	if s.Rewards != nil {
		if err := collect("rewards", s.Rewards.exportState()); err != nil {
			return nil, err
		}
	}
	if s.Couriers != nil {
		if err := collect("couriers", s.Couriers.exportState()); err != nil {
			return nil, err
		}
	}

	return states, nil
}

func (s PersistentServices) Restore(states map[string][]byte) error {
	restore := func(name string, target any) error {
		payload, exists := states[name]
		if !exists {
			return nil
		}
		if err := json.Unmarshal(payload, target); err != nil {
			return fmt.Errorf("decode %s service state: %w", name, err)
		}
		return nil
	}

	var auth authState
	if err := restore("auth", &auth); err != nil {
		return err
	}
	if auth.UsersByID != nil {
		s.Auth.UsersByID = auth.UsersByID
		s.Auth.UsersByEmail = make(map[string]*db.User, len(auth.UsersByID))
		for id, user := range auth.UsersByID {
			if hash, ok := auth.PasswordHashes[id]; ok {
				user.PasswordHash = hash
			}
			s.Auth.UsersByEmail[user.Email] = user
		}
	}
	if auth.Sessions != nil {
		s.Auth.Sessions = auth.Sessions
	}
	if auth.UserSessions != nil {
		s.Auth.UserSessions = auth.UserSessions
	}
	if auth.TokensByValue != nil {
		s.Auth.TokensByValue = auth.TokensByValue
	}
	if auth.MediatorInvitations != nil {
		s.Auth.MediatorInvitations = auth.MediatorInvitations
	}
	if auth.GoogleAccounts != nil {
		s.Auth.GoogleAccounts = auth.GoogleAccounts
	}
	if auth.GoogleEmails != nil {
		s.Auth.GoogleEmails = auth.GoogleEmails
	}
	if auth.TwoFactor != nil {
		s.Auth.TwoFactor = auth.TwoFactor
	}
	if auth.FacebookAccounts != nil {
		s.Auth.FacebookAccounts = auth.FacebookAccounts
	}
	if auth.Recoveries != nil {
		s.Auth.Recoveries = auth.Recoveries
	}

	var listings listingState
	if err := restore("listings", &listings); err != nil {
		return err
	}
	if listings.ListingsByID != nil {
		s.Listings.ListingsByID = listings.ListingsByID
	}
	if listings.DraftsBySeller != nil {
		s.Listings.DraftsBySeller = make(map[uuid.UUID]*db.Listing, len(listings.DraftsBySeller))
		for sellerID, draft := range listings.DraftsBySeller {
			if stored, ok := s.Listings.ListingsByID[draft.ID]; ok {
				s.Listings.DraftsBySeller[sellerID] = stored
			} else {
				s.Listings.DraftsBySeller[sellerID] = draft
			}
		}
	}
	if listings.MediaByListing != nil {
		s.Listings.MediaByListing = listings.MediaByListing
	}
	if listings.SavedListings != nil {
		s.Listings.SavedListings = listings.SavedListings
	}
	s.Listings.imeiPhotos = map[uuid.UUID]string{}
	for id, key := range listings.ImeiPhotos {
		if IsImeiPhotoKey(key) {
			s.Listings.imeiPhotos[id] = key
		}
	}

	var orders orderState
	if err := restore("orders", &orders); err != nil {
		return err
	}
	if orders.OrdersByID != nil {
		s.Orders.OrdersByID = orders.OrdersByID
		for _, order := range s.Orders.OrdersByID {
			order.Listing = s.Listings.ListingsByID[order.ListingID]
			order.Buyer = s.Auth.UsersByID[order.BuyerID]
		}
	}
	if orders.OrdersByBuyer != nil {
		s.Orders.OrdersByBuyer = orders.OrdersByBuyer
	}
	if orders.OrdersBySeller != nil {
		s.Orders.OrdersBySeller = orders.OrdersBySeller
	}
	if orders.MessagesByOrder != nil {
		s.Orders.MessagesByOrder = orders.MessagesByOrder
	}
	if orders.Reviews != nil {
		s.Orders.Reviews = orders.Reviews
	}
	if orders.Strikes != nil {
		s.Orders.Strikes = orders.Strikes
	}
	if orders.CancelRequests != nil {
		s.Orders.CancelRequests = orders.CancelRequests
	}
	if orders.ShipTo != nil {
		s.Orders.shipTo = orders.ShipTo
	}
	// Ratings come from reviews: accounts saved before reviews existed showed
	// 5.00 from none.
	s.Orders.RecountSellerRatings()

	var ledger map[uuid.UUID][]db.EscrowTransaction
	if err := restore("escrow", &ledger); err != nil {
		return err
	}
	if ledger != nil {
		s.Escrow.ledger = ledger
	}

	var payments paymentState
	if err := restore("payments", &payments); err != nil {
		return err
	}
	if payments.Payments != nil {
		s.Payments.payments = payments.Payments
	}
	if payments.PaymentMethods != nil {
		trustExistingPayoutAccounts(payments.PaymentMethods)
		s.Payments.paymentMethods = payments.PaymentMethods
	}
	if payments.Refunds != nil {
		s.Payments.refunds = payments.Refunds
	}
	if payments.RecipientCodes != nil {
		s.Payments.recipientCodes = payments.RecipientCodes
	}
	if payments.Businesses != nil {
		s.Payments.businesses = payments.Businesses
	}
	if payments.ReturnCosts != nil {
		s.Payments.returnCosts = payments.ReturnCosts
	}
	if payments.CourierRecharges != nil {
		s.Payments.courierRecharges = payments.CourierRecharges
	}
	if payments.Payouts != nil {
		s.Payments.payouts = payments.Payouts
		for _, list := range s.Payments.payouts {
			for _, p := range list {
				p.RecipientCode = payments.PayoutRecipients[p.ID]
			}
		}
	}
	// Paid, unsent orders saved before the ship-by deadline existed get one
	// now (3 days, counted from now: their sellers were never told).
	paidAt := map[uuid.UUID]time.Time{}
	for _, p := range s.Payments.payments {
		if p != nil && p.PaidAt != nil {
			paidAt[p.OrderID] = *p.PaidAt
		}
	}
	if n := s.Orders.BackfillShipBy(time.Now(), paidAt); n > 0 {
		log.Printf("[ORDER] Gave %d paid, unsent orders a ship-by deadline", n)
	}

	var disputes disputeState
	if err := restore("disputes", &disputes); err != nil {
		return err
	}
	if disputes.DisputesByID != nil {
		s.Disputes.DisputesByID = disputes.DisputesByID
	}
	if disputes.EvidenceByDsp != nil {
		s.Disputes.EvidenceByDsp = disputes.EvidenceByDsp
	}
	if disputes.AppealsByDsp != nil {
		s.Disputes.AppealsByDsp = disputes.AppealsByDsp
	}
	if disputes.Timelines != nil {
		s.Disputes.Timelines = disputes.Timelines
	}
	if disputes.ReturnAddresses != nil {
		s.Disputes.returnAddr = disputes.ReturnAddresses
	}

	var kyc kycState
	if err := restore("kyc", &kyc); err != nil {
		return err
	}
	if kyc.Verifications != nil {
		s.KYC.Verifications = kyc.Verifications
	}
	if kyc.ActiveJobMap != nil {
		s.KYC.activeJobMap = kyc.ActiveJobMap
	}

	var reports map[uuid.UUID]*db.Report
	if err := restore("moderation", &reports); err != nil {
		return err
	}
	if reports != nil {
		// Reports saved before T6 have no TargetUserID; an account report's
		// target is the account itself.
		for _, r := range reports {
			if r.TargetUserID == uuid.Nil && r.TargetType == db.ReportTargetUser {
				r.TargetUserID = r.TargetID
			}
		}
		s.Moderation.reportsByID = reports
	}
	var accountActions map[uuid.UUID][]*db.AccountAction
	if err := restore("account_actions", &accountActions); err != nil {
		return err
	}
	if accountActions != nil {
		s.Moderation.accountActions = accountActions
	}

	var notifications map[uuid.UUID][]db.Notification
	if err := restore("notifications", &notifications); err != nil {
		return err
	}
	if notifications != nil {
		s.Notifications.notifications = notifications
	}

	var waitlist waitlistState
	if err := restore("waitlist", &waitlist); err != nil {
		return err
	}
	if waitlist.EntriesByID != nil {
		s.Waitlist.mu.Lock()
		s.Waitlist.restoreEntries(waitlist.EntriesByID, waitlist.TotalSlots)
		s.Waitlist.mu.Unlock()
	}

	var support supportState
	if err := restore("support", &support); err != nil {
		return err
	}
	if support.TicketsByNumber != nil {
		s.Support.ticketsByNumber = support.TicketsByNumber
	}
	if support.TicketsBySession != nil {
		s.Support.ticketsBySession = make(map[string]*db.SupportTicket, len(support.TicketsBySession))
		for sessionID, ticket := range support.TicketsBySession {
			if stored, ok := s.Support.ticketsByNumber[ticket.TicketNumber]; ok {
				s.Support.ticketsBySession[sessionID] = stored
			} else {
				s.Support.ticketsBySession[sessionID] = ticket
			}
		}
	}
	if support.MessagesBySession != nil {
		s.Support.messagesBySession = support.MessagesBySession
	}
	if support.TicketSeq != 0 {
		s.Support.ticketSeq = support.TicketSeq
	}

	if s.EmailLog != nil {
		var emailLog emailLogState
		if err := restore("email_log", &emailLog); err != nil {
			return err
		}
		s.EmailLog.restoreState(emailLog)
	}
	if s.MediaJobs != nil {
		var mediaJobs mediaJobState
		if err := restore("media_jobs", &mediaJobs); err != nil {
			return err
		}
		s.MediaJobs.restoreState(mediaJobs)
	}
	if s.Rewards != nil {
		var rewards rewardState
		if err := restore("rewards", &rewards); err != nil {
			return err
		}
		s.Rewards.restoreState(rewards)
	}
	if s.Couriers != nil {
		var couriers courierState
		if err := restore("couriers", &couriers); err != nil {
			return err
		}
		s.Couriers.restoreState(couriers)
	}

	return nil
}

type persistErrorResponseWriter struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func newPersistErrorResponseWriter() *persistErrorResponseWriter {
	return &persistErrorResponseWriter{header: make(http.Header)}
}

func (w *persistErrorResponseWriter) Header() http.Header {
	return w.header
}

func (w *persistErrorResponseWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
}

func (w *persistErrorResponseWriter) Write(data []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.body.Write(data)
}

// NotificationStreamPath is the live bell stream (Server-Sent Events).
const NotificationStreamPath = "/api/notifications/stream"

// IsNotificationStream is true for exactly GET /api/notifications/stream.
func IsNotificationStream(r *http.Request) bool {
	return r.Method == http.MethodGet && r.URL.Path == NotificationStreamPath
}

func PersistingHandler(next http.Handler, persist func(context.Context) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Health probes change nothing, and must answer even while saves
		// fail: a failing probe gets the server restarted, losing whatever
		// is in memory and not yet saved. /health reports the saves instead.
		if IsHealthPath(r.URL.Path) && (r.Method == http.MethodGet || r.Method == http.MethodHead) {
			next.ServeHTTP(w, r)
			return
		}
		// The live bell stream stays open for minutes and must reach the
		// browser as it is written, so it gets the real writer instead of the
		// buffer below (which holds the whole answer until the request ends).
		// Skipping the save is correct: the stream changes no state. The
		// sign-in check may bump the session's last-seen time; the next save
		// (any other request or a background sweep) picks that up.
		if IsNotificationStream(r) {
			next.ServeHTTP(w, r)
			return
		}
		captured := newPersistErrorResponseWriter()
		next.ServeHTTP(captured, r)

		if err := persist(r.Context()); err != nil {
			for key := range w.Header() {
				w.Header().Del(key)
			}
			if errors.Is(err, db.ErrWriterReplaced) {
				writeUpdating(w)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":"application state could not be persisted"}`))
			return
		}

		for key, values := range captured.header {
			for _, value := range values {
				w.Header().Add(key, value)
			}
		}
		status := captured.status
		if status == 0 {
			status = http.StatusOK
		}
		w.WriteHeader(status)
		_, _ = w.Write(captured.body.Bytes())
	})
}

type stateWriter interface {
	SaveServiceStates(context.Context, map[string][]byte) error
}

// NewStatePersistFunc returns a function that saves the services' state. It
// remembers what it last saved and writes only the sections that changed, so a
// request that changes nothing (most reads) makes no database call. The first
// call writes everything.
func NewStatePersistFunc(store stateWriter, services PersistentServices) func(context.Context) error {
	var mu sync.Mutex
	saved := make(map[string][sha256.Size]byte)
	return func(ctx context.Context) error {
		mu.Lock()
		defer mu.Unlock()
		states, err := services.Export()
		if err != nil {
			return err
		}
		changed := make(map[string][]byte)
		sums := make(map[string][sha256.Size]byte, len(states))
		for name, payload := range states {
			sum := sha256.Sum256(payload)
			sums[name] = sum
			if previous, ok := saved[name]; !ok || previous != sum {
				changed[name] = payload
			}
		}
		if len(changed) == 0 {
			return nil
		}
		if err := store.SaveServiceStates(ctx, changed); err != nil {
			return err
		}
		for name := range changed {
			saved[name] = sums[name]
		}
		return nil
	}
}

// PersistWithRetry runs persist up to attempts times, waiting a little longer
// after each failure. It covers brief database hiccups at start-up, such as a
// sleeping Neon compute waking up or a save colliding with the previous
// instance during a deploy. It returns the last error.
func PersistWithRetry(ctx context.Context, persist func(context.Context) error, attempts int, firstDelay time.Duration) error {
	if attempts < 1 {
		attempts = 1
	}
	delay := firstDelay
	var err error
	for attempt := 1; attempt <= attempts; attempt++ {
		if err = persist(ctx); err == nil {
			return nil
		}
		if attempt == attempts {
			break
		}
		log.Printf("[WARN] PostgreSQL state save failed (attempt %d of %d), retrying in %s: %v", attempt, attempts, delay, err)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
		delay *= 2
	}
	return err
}
