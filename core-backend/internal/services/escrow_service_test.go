package services

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func escrowTestFixture(state db.EscrowState) (*EscrowService, *OrderService, *db.Order, uuid.UUID) {
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	buyerID := uuid.New()
	order := &db.Order{
		ID:          uuid.New(),
		BuyerID:     buyerID,
		EscrowState: state,
		ItemPrice:   100,
		PlatformFee: 5,
		TotalAmount: 105,
		Currency:    "NGN",
		Listing:     &db.Listing{SellerID: uuid.New()},
	}
	listings.ListingsByID[order.ListingID] = order.Listing
	orders.OrdersByID[order.ID] = order
	return NewEscrowService(orders, auth), orders, order, buyerID
}

func TestAppendLedgerEntryTracksBalanceAndRejectsOverspend(t *testing.T) {
	service, _, order, buyerID := escrowTestFixture(db.EscrowStateCreated)
	ctx := context.Background()

	deposit, err := service.AppendLedgerEntry(ctx, order.ID, db.EscrowTxDeposit, 105, "NGN", &buyerID, nil, "deposit-1", "")
	if err != nil {
		t.Fatalf("deposit entry failed: %v", err)
	}
	if deposit.BalanceAfter != 105 {
		t.Errorf("deposit balance = %.2f, want 105", deposit.BalanceAfter)
	}
	fee, err := service.AppendLedgerEntry(ctx, order.ID, db.EscrowTxPlatformFee, 5, "NGN", nil, nil, "fee-1", "")
	if err != nil {
		t.Fatalf("platform fee entry failed: %v", err)
	}
	if fee.BalanceAfter != 100 {
		t.Errorf("post-fee balance = %.2f, want 100", fee.BalanceAfter)
	}
	if _, err := service.AppendLedgerEntry(ctx, order.ID, db.EscrowTxRelease, 101, "NGN", nil, nil, "release-too-much", ""); err == nil {
		t.Fatal("ledger allowed a debit larger than available balance")
	}
	if _, err := service.AppendLedgerEntry(ctx, order.ID, db.EscrowTxDeposit, -1, "NGN", nil, nil, "negative", ""); err == nil {
		t.Fatal("ledger accepted a negative transaction amount")
	}
}

func TestFundEscrowAndStartInspectionPeriod(t *testing.T) {
	service, _, order, buyerID := escrowTestFixture(db.EscrowStateCreated)
	ctx := context.Background()

	funded, err := service.FundEscrow(ctx, order.ID, buyerID, db.PaymentMethodCard, "gateway-123")
	if err != nil {
		t.Fatalf("FundEscrow returned error: %v", err)
	}
	if funded.EscrowState != db.EscrowStateFundsHeld {
		t.Errorf("funded state = %q, want funds held", funded.EscrowState)
	}
	ledger, err := service.GetLedger(ctx, order.ID, buyerID)
	if err != nil {
		t.Fatalf("GetLedger returned error: %v", err)
	}
	if len(ledger) != 2 || ledger[0].TransactionType != db.EscrowTxDeposit ||
		ledger[0].Reference != "gateway-123" || ledger[1].TransactionType != db.EscrowTxPlatformFee {
		t.Errorf("unexpected funding ledger: %+v", ledger)
	}

	if _, err := service.TransitionToInTransit(ctx, order.ID, order.Listing.SellerID, "TRACK-123", "Test Courier", testProof(order.Listing.SellerID, "")); err != nil {
		t.Fatalf("TransitionToInTransit returned error: %v", err)
	}
	inspection, err := service.StartInspectionPeriod(ctx, order.ID)
	if err != nil {
		t.Fatalf("StartInspectionPeriod returned error: %v", err)
	}
	if inspection.EscrowState != db.EscrowStateInspectionPeriod ||
		inspection.InspectionExpiresAt == nil ||
		time.Until(*inspection.InspectionExpiresAt) < 47*time.Hour {
		t.Errorf("inspection window not initialized as expected: %+v", inspection)
	}
}

func TestEscrowStatusAndLedgerEnforceOrderAccess(t *testing.T) {
	service, _, order, buyerID := escrowTestFixture(db.EscrowStateFundsHeld)
	ctx := context.Background()
	if _, err := service.AppendLedgerEntry(ctx, order.ID, db.EscrowTxDeposit, 105, "NGN", nil, nil, "deposit", ""); err != nil {
		t.Fatalf("AppendLedgerEntry returned error: %v", err)
	}

	status, err := service.GetEscrowStatus(ctx, order.ID, buyerID)
	if err != nil {
		t.Fatalf("GetEscrowStatus returned error: %v", err)
	}
	if status.OrderID != order.ID || status.EscrowState != db.EscrowStateFundsHeld || status.LedgerEntriesCount != 1 {
		t.Errorf("unexpected escrow status: %+v", status)
	}
	if _, err := service.GetLedger(ctx, order.ID, uuid.New()); err == nil || !strings.Contains(err.Error(), "forbidden") {
		t.Errorf("GetLedger unauthorized error = %v, want forbidden", err)
	}
}

// A buyer tapping release while the auto-release worker runs must pay the
// seller once.
func TestReleaseFundsToSellerPaysOnceUnderRace(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	listings := NewListingService(auth)
	buyerID := uuid.New()
	listing := &db.Listing{ID: uuid.New(), SellerID: uuid.New(), Status: db.ListingLocked}
	listings.ListingsByID[listing.ID] = listing
	orders := NewOrderService(listings, auth)
	order := &db.Order{ID: uuid.New(), ListingID: listing.ID, BuyerID: buyerID, EscrowState: db.EscrowStateInspectionPeriod, ItemPrice: 100000, Currency: "NGN"}
	orders.OrdersByID[order.ID] = order
	escrow := NewEscrowService(orders, auth)
	if _, err := escrow.AppendLedgerEntry(ctx, order.ID, db.EscrowTxDeposit, 300000, "NGN", &buyerID, nil, "DEP", "funded"); err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); _, _ = escrow.BuyerRelease(ctx, order.ID, buyerID) }()
		go func() { defer wg.Done(); _, _ = escrow.ReleaseFundsToSeller(ctx, order.ID, false, "auto") }()
	}
	wg.Wait()

	if !hasLedgerEntry(escrow, order.ID, db.EscrowTxRelease) {
		t.Fatal("no release")
	}
	n := 0
	for _, e := range escrow.ledger[order.ID] {
		if e.TransactionType == db.EscrowTxRelease {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("release entries = %d, want 1", n)
	}
	if listing.Status != db.ListingSold {
		t.Errorf("listing status = %s, want sold", listing.Status)
	}
}
