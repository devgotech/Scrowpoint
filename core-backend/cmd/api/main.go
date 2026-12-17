package main

import (
	"bufio"
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/api"
	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/courier"
	"core-backend/internal/db"
	"core-backend/internal/notify"
	"core-backend/internal/services"
	"core-backend/internal/workers"
)

func main() {
	if err := loadLocalEnv(); err != nil {
		log.Fatalf("[FATAL] Could not load local environment: %v", err)
	}

	env := os.Getenv("ENV")
	if env == "" {
		env = "development"
		if err := os.Setenv("ENV", env); err != nil {
			log.Fatalf("[FATAL] Could not set runtime environment: %v", err)
		}
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	jwtSecret := os.Getenv("JWT_SECRET")
	if jwtSecret == "" {
		if env == "production" {
			log.Fatalf("[FATAL] JWT_SECRET environment variable must be set in production mode")
		}
		jwtSecret = "dev-insecure-scrowpoint-local-jwt-key-do-not-use-in-prod"
		log.Println("[WARN] Running with fallback dev JWT secret. Do NOT use in production!")
	}

	paystackSecret := os.Getenv("PAYSTACK_SECRET_KEY")
	if paystackSecret == "" {
		if env == "production" {
			log.Fatalf("[FATAL] PAYSTACK_SECRET_KEY must be configured in production mode")
		}
		log.Println("[WARN] PAYSTACK_SECRET_KEY is not configured; checkout will be unavailable")
	}

	smilePartnerID := os.Getenv("SMILE_ID_PARTNER_ID")
	smileAPIKey := os.Getenv("SMILE_ID_API_KEY")

	log.Printf("[INFO] Initializing Scrowpoint Escrow Core Backend (Environment: %s)...", env)

	startupCtx, startupCancel := context.WithTimeout(context.Background(), 30*time.Second)
	postgres, err := db.OpenPostgres(startupCtx, os.Getenv("DATABASE_URL"), os.Getenv("DATABASE_URL_UNPOOLED"))
	startupCancel()
	if err != nil {
		log.Fatalf("[FATAL] PostgreSQL startup failed: %v", err)
	}
	defer postgres.Close()

	jwtMw := middleware.NewAuthMiddleware(jwtSecret)

	authService := services.NewAuthService()
	jwtMw.SetSessionValidator(authService)
	userService := services.NewUserService(authService)
	smileClient := services.NewSmileIDClient(
		smilePartnerID,
		smileAPIKey,
		services.SmileIDClientConfig{Environment: os.Getenv("SMILE_ID_ENVIRONMENT")},
	)
	kycService := services.NewKYCService(authService, smileClient)
	listingService := services.NewListingService(authService)
	orderService := services.NewOrderService(listingService, authService)
	escrowService := services.NewEscrowService(orderService, authService)
	paymentService := services.NewPaymentService(
		paystackSecret,
		escrowService,
		orderService,
		authService,
		services.PaymentServiceConfig{
			PaystackAPIBaseURL: os.Getenv("PAYSTACK_API_BASE_URL"),
			FrontendBaseURL:    os.Getenv("FRONTEND_BASE_URL"),
		},
	)
	disputeService := services.NewDisputeService(orderService, escrowService, authService)
	// Videos wait here for the media service (poster, smaller copy, length).
	mediaJobs := services.NewMediaJobQueue()
	listingService.MediaJobs = mediaJobs
	disputeService.MediaJobs = mediaJobs
	mediaJobs.OnComplete(services.MediaJobListingVideo, listingService.ApplyVideoResult)
	mediaJobs.OnComplete(services.MediaJobDisputeVideo, disputeService.ApplyVideoResult)
	moderationService := services.NewModerationService(authService, disputeService, orderService, kycService)
	notificationService := services.NewNotificationService()
	waitlistService := services.NewWaitlistService()
	if services.InviteOnlySignups() {
		// Before launch, only people holding a founding invite can create an
		// account. Existing accounts sign in as normal. SIGNUP_MODE=open lifts it.
		authService.SignupGate = services.InviteGate(waitlistService)
		log.Println("[INFO] Sign-ups are invite-only (set SIGNUP_MODE=open to allow anyone)")
	}
	supportService := services.NewSupportService()
	moderationService.SetMetricsSources(escrowService, paymentService, supportService)
	foundingService := services.NewFoundingService(authService, waitlistService)

	// Fee rewards: founding and friend discounts and credit in every fee
	// quote, and the ledger of fee credit earned through referrals.
	rewardService := services.NewRewardService(authService, orderService, foundingService, kycService, paymentService)
	orderService.SetPricer(rewardService)
	authService.OnBecameStaff = func(userID uuid.UUID) { rewardService.ClearStaffCredit(userID, time.Now()) }

	// Email log: per-category send counts and recent sends (masked), persisted
	// with the other state and readable at GET /api/admin/email-stats.
	emailLog := services.NewEmailLog()

	// Order and payout emails: the services report events and the notifier
	// emails the buyer or seller in the background.
	events := services.NewEvents()
	orderService.SetEvents(events)
	escrowService.SetEvents(events)
	paymentService.SetEvents(events)
	paymentService.SetSmileID(smileClient)
	paymentService.SetDisputes(disputeService)
	kycService.SetEvents(events)
	authService.SetEvents(events) // staff role changes
	moderationService.SetEvents(events)
	moderationService.SetListings(listingService)
	rewardService.SetEvents(events)
	// Courier through Scrowpoint (D6): off unless COURIER_PROVIDER is set.
	// A set but broken configuration stops the server rather than quietly
	// turning couriers off.
	courierConfig := courier.ConfigFromEnv()
	courierProvider, err := courier.New(courierConfig, nil)
	if err != nil {
		log.Fatalf("[FATAL] Courier configuration: %v", err)
	}
	courierService := services.NewCourierService(courierProvider, orderService, authService)
	courierService.SetEvents(events)
	courierService.SetAutoBook(true)
	paymentService.SetCouriers(courierService)
	if courierService.Configured() {
		where := "sandbox"
		if strings.TrimRight(courierConfig.BaseURL, "/") == courier.TerminalLiveURL {
			where = "live"
		}
		log.Printf("[INFO] Courier delivery through Scrowpoint is ON (%s, %s)", courierService.ProviderName(), where)
	}
	mailer := services.NewSMTPEmailSenderFromEnv()
	if missing := mailer.MissingSettings(); len(missing) > 0 && env != "development" {
		// Without these every email (sign-up codes, password resets, order and
		// payout notices) fails; the failures show in GET /api/admin/email-stats.
		log.Printf("[WARN] Email delivery is OFF in %s: missing %s", strings.ToUpper(env), strings.Join(missing, ", "))
	}
	events.Listen(notify.New(mailer, emailLog, authService.GetUserByID, os.Getenv("FRONTEND_BASE_URL")).
		WithInApp(notificationService).
		WithReviewInbox(complianceInbox()).
		Handle)
	persistentServices := services.PersistentServices{
		EmailLog:      emailLog,
		Rewards:       rewardService,
		MediaJobs:     mediaJobs,
		Auth:          authService,
		Listings:      listingService,
		Orders:        orderService,
		Escrow:        escrowService,
		Payments:      paymentService,
		Disputes:      disputeService,
		KYC:           kycService,
		Moderation:    moderationService,
		Notifications: notificationService,
		Waitlist:      waitlistService,
		Support:       supportService,
		Couriers:      courierService,
	}
	// Take over saving before loading: from here on, saves from an older
	// server (still running during a deploy) are refused, so everything it
	// saved is in what this one loads and nothing it saves later overwrites ours.
	generation, err := postgres.ClaimWriter(context.Background())
	if err != nil {
		log.Fatalf("[FATAL] PostgreSQL application state claim failed: %v", err)
	}
	log.Printf("[PERSIST] Saving application state as writer #%d", generation)
	states, err := postgres.LoadServiceStates(context.Background())
	if err != nil {
		log.Fatalf("[FATAL] PostgreSQL application state load failed: %v", err)
	}
	if err := persistentServices.Restore(states); err != nil {
		log.Fatalf("[FATAL] PostgreSQL application state restore failed: %v", err)
	}
	// Staff accounts get no founding perk, invite code or fee credit. Clean
	// up any left from before that rule (safe to run on every start).
	services.ClearStaffPerks(authService, rewardService, time.Now())
	// Refunded orders used to leave their listing locked for good. Take any
	// such listing off sale for its seller to check and relist (once: later
	// starts find none). Saved with the first save below.
	if moved := orderService.RepairRefundedListings(time.Now()); moved > 0 {
		log.Printf("[REPAIR] Took %d listings of refunded or cancelled orders off sale (they were stuck locked)", moved)
	}
	saveMonitor := services.NewSaveMonitor()
	persistState := saveMonitor.Wrap(services.NewStatePersistFunc(postgres, persistentServices))
	// Refunds and payouts are saved before they go to Paystack, so a restart
	// can never send the same money twice.
	paymentService.SetCheckpoint(persistState)
	// Courier bookings are saved as claimed before the label is paid for.
	courierService.SetCheckpoint(persistState)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// Once a newer server has taken over, stop the background jobs (money
	// included); requests are turned away until Render stops this server.
	saveMonitor.OnReplaced(cancel)
	shutdown := newShutdownOnce()

	// Development may seed a demo admin; production uses an explicit one-time secret bootstrap.
	if env == "development" && os.Getenv("SEED_DEV_ADMIN") != "false" {
		devAdminEmail := os.Getenv("DEV_ADMIN_EMAIL")
		if devAdminEmail == "" {
			devAdminEmail = "admin@scrowpoint.com"
		}
		devAdminPass := os.Getenv("DEV_ADMIN_PASSWORD")
		if devAdminPass == "" {
			devAdminPass = "AdminPassword123!"
		}

		adminUser, err := authService.SignUp(ctx, services.SignUpInput{
			Email:    devAdminEmail,
			Password: devAdminPass,
			Name:     "Lead Compliance Officer (Dev Seed)",
			Role:     db.RoleAdmin,
			Phone:    "+2348000000001",
			Location: "Lagos, Nigeria",
		})
		if err == nil {
			now := adminUser.CreatedAt
			adminUser.EmailVerifiedAt = &now
			adminUser.KYCStatus = db.KYCApproved
			log.Printf("[DEV-SEED] Development Admin seeded: %s", adminUser.Email)
		} else if repaired, _ := authService.RepairAdminPassword(ctx, devAdminEmail, devAdminPass); repaired {
			log.Printf("[DEV-SEED] Restored the missing password on development admin: %s", devAdminEmail)
		}
	} else if env == "production" || env == "staging" {
		bootstrapEmail := strings.TrimSpace(os.Getenv("BOOTSTRAP_ADMIN_EMAIL"))
		bootstrapPassword := os.Getenv("BOOTSTRAP_ADMIN_PASSWORD")
		if (bootstrapEmail == "") != (bootstrapPassword == "") {
			log.Fatal("[FATAL] BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be configured together")
		}
		if bootstrapEmail != "" {
			if len(bootstrapPassword) < 12 {
				log.Fatal("[FATAL] BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters long")
			}
			authService.Mu.RLock()
			hasAdmin := false
			for _, user := range authService.UsersByID {
				if user.Role == db.RoleAdmin {
					hasAdmin = true
					break
				}
			}
			authService.Mu.RUnlock()
			if hasAdmin {
				repaired, err := authService.RepairAdminPassword(ctx, bootstrapEmail, bootstrapPassword)
				if err != nil {
					log.Fatalf("[FATAL] %s admin password repair failed: %v", strings.ToUpper(env), err)
				}
				if repaired {
					log.Printf("[BOOTSTRAP] Restored the missing password on %s admin: %s", strings.ToUpper(env), bootstrapEmail)
				} else {
					log.Printf("[INFO] %s admin already exists; bootstrap credentials were not used.", strings.ToUpper(env))
				}
			} else {
				adminUser, err := authService.SignUp(ctx, services.SignUpInput{
					Email:    bootstrapEmail,
					Password: bootstrapPassword,
					Name:     "Platform Administrator",
					Role:     db.RoleAdmin,
				})
				if err != nil {
					log.Fatalf("[FATAL] Production admin bootstrap failed: %v", err)
				}
				now := time.Now()
				adminUser.EmailVerifiedAt = &now
				log.Printf("[BOOTSTRAP] Initial %s admin provisioned: %s", strings.ToUpper(env), adminUser.Email)
			}
		} else {
			log.Printf("[INFO] %s admin bootstrap is disabled; no bootstrap credentials configured.", strings.ToUpper(env))
		}
	}
	if err := services.PersistWithRetry(context.Background(), persistState, 5, 2*time.Second); err != nil {
		log.Fatalf("[FATAL] Initial PostgreSQL application state save failed: %v", err)
	}

	authHandler := handlers.NewAuthHandler(authService, jwtMw, services.NewSMTPEmailSenderFromEnv()).WithEmailLog(emailLog).
		WithAuditStore(postgres).
		WithAccountDeletion(services.NewAccountDeletion(authService, listingService, orderService, paymentService).WithDisputes(disputeService))
	userHandler := handlers.NewUserHandler(userService)
	mediaHandler := handlers.NewMediaHandler()
	kycHandler := handlers.NewKYCHandler(kycService).WithDocumentLinks(mediaHandler.IdentityDocumentURL)
	listingHandler := handlers.NewListingHandler(listingService)
	orderHandler := handlers.NewOrderHandler(orderService)
	orderHandler.SetDisputes(disputeService)
	escrowHandler := handlers.NewEscrowHandler(escrowService)
	paymentHandler := handlers.NewPaymentHandler(paymentService).WithMailer(authHandler)
	disputeHandler := handlers.NewDisputeHandler(disputeService)
	adminHandler := handlers.NewAdminHandler(disputeService, moderationService, mediaHandler)
	notificationHandler := handlers.NewNotificationHandler(notificationService)
	waitlistHandler := handlers.NewWaitlistHandler(waitlistService).
		WithMailer(authHandler).
		WithAccounts(foundingService)
	supportHandler := handlers.NewSupportHandler(supportService).WithMailer(authHandler)

	router := api.NewRouter(
		authHandler,
		userHandler,
		kycHandler,
		listingHandler,
		orderHandler,
		escrowHandler,
		paymentHandler,
		disputeHandler,
		adminHandler,
		notificationHandler,
		jwtMw,
		mediaHandler,
	)
	router.RegisterExtendedHandlers(waitlistHandler, supportHandler)
	router.RegisterIdentityAdmin(handlers.NewAdminIdentityHandler(authService, kycService, paymentService).
		WithEmail(authHandler.DeliverEmail).
		WithEmailLog(emailLog))
	router.RegisterQueueState(handlers.NewAdminQueueStateHandler(disputeService, kycService, supportService, paymentService, authService))
	router.SetStaffHandler(handlers.NewStaffHandler(authService, disputeService))
	router.SetAuditStore(postgres)
	emailWebhook := handlers.NewEmailWebhookHandler(emailLog)
	if !emailWebhook.Configured() {
		log.Printf("[WARN] RESEND_WEBHOOK_SECRET is not set; bounces and spam complaints aren't tracked")
	}
	router.SetEmailWebhook(emailWebhook)
	mediaJobsHandler := handlers.NewMediaJobsHandler(mediaJobs)
	if !mediaJobsHandler.Configured() {
		log.Printf("[WARN] MEDIA_SERVICE_TOKEN is not set (or shorter than 32 characters); videos get no poster or smaller copy")
	}
	router.SetMediaJobs(mediaJobsHandler)
	router.SetCourierHandler(handlers.NewCourierHandler(courierService))
	router.RegisterRewards(handlers.NewRewardsHandler(rewardService))
	router.SetHealthDetails(func() map[string]interface{} {
		return map[string]interface{}{
			"persistence":      saveMonitor.Status(),
			"smileIdAutoCheck": kycService.SmileIDAutoCheckStatus(),
		}
	})
	router.SetHealthy(func() bool { return !saveMonitor.Replaced() })
	buildCommit, buildBranch := api.BuildInfoFromEnv()
	router.SetBuildInfo(buildCommit, buildBranch)
	if buildCommit == "" {
		log.Printf("[INFO] Build: commit unknown (RENDER_GIT_COMMIT not set)")
	} else {
		log.Printf("[INFO] Build: commit %s branch %q", buildCommit, buildBranch)
	}
	persistingRouter := saveMonitor.Guard(services.PersistingHandler(router, persistState))

	cronInterval := 30 * time.Second
	escrowWorker := workers.NewEscrowWorker(
		orderService,
		escrowService,
		disputeService,
		notificationService,
		cronInterval,
	)
	escrowWorker.SetPersistenceHook(persistState)
	escrowWorker.SetCouriers(courierService)
	escrowWorker.Start(ctx)
	saveMonitor.OnReplaced(escrowWorker.Stop)

	// Fallback for Smile ID results whose callback never arrived: ask Smile ID
	// directly for submitted jobs still waiting after a couple of minutes.
	go kycService.RunSmileIDReconciler(ctx, time.Minute, persistState)
	// Returns held credit, expires old credit and rewards referrers once a
	// friend's first purchase completes.
	go rewardService.RunRewardSweeper(ctx, 30*time.Second, persistState)
	// Pays sellers and refunds buyers through Paystack for settled orders.
	go paymentService.RunMoneySweeper(ctx, 30*time.Second, persistState)
	go escrowService.RunMutualCancelSweeper(ctx, time.Minute, persistState)
	// Sends a dispute to a mediator once the seller's 24 hours to respond run out.
	go disputeService.RunDisputeSweeper(ctx, time.Minute, persistState)

	serverAddr := fmt.Sprintf(":%s", port)
	// No WriteTimeout on purpose: the live bell stream
	// (GET /api/notifications/stream) stays open for minutes. Keep it that
	// way, or exempt that path, if a timeout is ever added.
	srv := &http.Server{
		Addr:    serverAddr,
		Handler: persistingRouter,
	}
	// Shutdown waits for open requests, and a bell stream's request context
	// isn't cancelled by it, so every deploy (and a replaced server's exit)
	// would wait the full timeout. End the streams as soon as Shutdown starts;
	// browsers reconnect by themselves.
	srv.RegisterOnShutdown(notificationService.Hub().Shutdown)

	// A replaced server can't save anything, so it skips the final save.
	stop := func() {
		escrowWorker.Stop()
		if !saveMonitor.Replaced() {
			if err := persistState(context.Background()); err != nil {
				log.Printf("[SHUTDOWN] Could not persist final application state: %v", err)
			}
		}
		shutdownCtx, sCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer sCancel()
		_ = srv.Shutdown(shutdownCtx)
		cancel()
	}

	go func() {
		sigChan := make(chan os.Signal, 1)
		signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)
		<-sigChan

		log.Println("[SHUTDOWN] Terminating server and background workers...")
		shutdown.Run(stop)
	}()

	// Once replaced, give the host a moment to move traffic to the new
	// server, then exit with an error so the host restarts this one if it is
	// still the live instance (it then claims saving again and reloads state).
	saveMonitor.OnReplaced(func() {
		grace := replacedExitGrace(os.Getenv("REPLACED_EXIT_AFTER_SECONDS"))
		time.Sleep(grace)
		log.Printf("[PERSIST] Another server took over saving %s ago; shutting this one down so traffic moves to the new server.", grace)
		shutdown.Run(stop)
		os.Exit(1)
	})

	log.Printf("[READY] Core Backend API listening on %s", serverAddr)
	log.Println("[WORKER] 48-Hour Inspection Auto-Release & Dispute SLA Timer ACTIVE")

	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("[FATAL] Server error: %v", err)
	}
	// ListenAndServe returns as soon as Shutdown starts; wait for it to finish.
	shutdown.Wait()
	if saveMonitor.Replaced() {
		os.Exit(1)
	}
}

func loadLocalEnv() error {
	for _, path := range []string{".env", ".env.local", "../.env", "../.env.local"} {
		file, err := os.Open(path)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return fmt.Errorf("open %s", path)
		}
		scanner := bufio.NewScanner(file)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			line = strings.TrimSpace(strings.TrimPrefix(line, "export "))
			key, value, found := strings.Cut(line, "=")
			if !found {
				continue
			}
			key = strings.TrimSpace(key)
			value = strings.TrimSpace(value)
			if len(value) >= 2 && value[0] == '"' && value[len(value)-1] == '"' {
				if unquoted, err := strconv.Unquote(value); err == nil {
					value = unquoted
				}
			} else if len(value) >= 2 && value[0] == '\'' && value[len(value)-1] == '\'' {
				value = value[1 : len(value)-1]
			}
			if key != "" && os.Getenv(key) == "" {
				if err := os.Setenv(key, value); err != nil {
					_ = file.Close()
					return fmt.Errorf("set environment variable %s", key)
				}
			}
		}
		if err := scanner.Err(); err != nil {
			_ = file.Close()
			return fmt.Errorf("read %s", path)
		}
		if err := file.Close(); err != nil {
			return fmt.Errorf("close %s", path)
		}
	}
	return nil
}

// complianceInbox is where "identity check needs review" alerts go:
// COMPLIANCE_INBOX_EMAIL, else the support inbox.
func complianceInbox() string {
	for _, key := range []string{"COMPLIANCE_INBOX_EMAIL", "SUPPORT_INBOX_EMAIL"} {
		if inbox := strings.TrimSpace(os.Getenv(key)); inbox != "" {
			return inbox
		}
	}
	return "support@scrowpoint.com"
}
