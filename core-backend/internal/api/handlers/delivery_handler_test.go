package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func (f *shipFixture) buyerStep(t *testing.T, action string, userID uuid.UUID) *httptest.ResponseRecorder {
	t.Helper()
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/orders/"+f.order.ID.String()+"/"+action, nil)
	switch action {
	case "received":
		f.handler.MarkReceived(recorder, request, userID)
	case "release":
		f.handler.ReleasePayment(recorder, request, userID)
	default:
		t.Fatalf("unknown action %q", action)
	}
	return recorder
}

func (f *shipFixture) releases(t *testing.T) int {
	t.Helper()
	entries, err := f.handler.escrowService.GetLedger(context.Background(), f.order.ID, f.buyer.ID)
	if err != nil {
		t.Fatalf("GetLedger: %v", err)
	}
	n := 0
	for _, entry := range entries {
		if entry.TransactionType == db.EscrowTxRelease {
			n++
		}
	}
	return n
}

func TestBuyerReceivesThenReleases(t *testing.T) {
	f := newShipFixture(t)

	// Nothing can happen before the seller ships.
	assertHandlerStatus(t, f.buyerStep(t, "received", f.buyer.ID), http.StatusConflict)
	if rec := f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"GIG","trackingNumber":"GIG-123"}`); rec.Code != http.StatusOK {
		t.Fatalf("ship: %d %s", rec.Code, rec.Body.String())
	}

	// Only the buyer says it arrived, and releasing must wait for that.
	assertHandlerStatus(t, f.buyerStep(t, "received", f.seller.ID), http.StatusForbidden)
	assertHandlerStatus(t, f.buyerStep(t, "release", f.buyer.ID), http.StatusConflict)
	assertHandlerStatus(t, f.buyerStep(t, "received", f.buyer.ID), http.StatusOK)
	if got := f.orders.OrdersByID[f.order.ID]; got.EscrowState != db.EscrowStateInspectionPeriod || got.InspectionExpiresAt == nil {
		t.Fatalf("received did not start inspection: %+v", got)
	}
	assertHandlerStatus(t, f.buyerStep(t, "received", f.buyer.ID), http.StatusConflict)

	// Only the buyer releases, once, and it's in the ledger.
	assertHandlerStatus(t, f.buyerStep(t, "release", f.seller.ID), http.StatusForbidden)
	assertHandlerStatus(t, f.buyerStep(t, "release", f.buyer.ID), http.StatusOK)
	assertHandlerStatus(t, f.buyerStep(t, "release", f.buyer.ID), http.StatusConflict)
	if got := f.orders.OrdersByID[f.order.ID]; got.EscrowState != db.EscrowStateCompleted || got.CompletedAt == nil {
		t.Fatalf("release did not complete the order: %+v", got)
	}
	if n := f.releases(t); n != 1 {
		t.Fatalf("release ledger entries = %d, want 1", n)
	}
}

func TestBuyerStepRejectsBadRequests(t *testing.T) {
	f := newShipFixture(t)
	recorder := httptest.NewRecorder()
	f.handler.MarkReceived(recorder, httptest.NewRequest(http.MethodGet, "/api/orders/"+f.order.ID.String()+"/received", nil), f.buyer.ID)
	assertHandlerStatus(t, recorder, http.StatusMethodNotAllowed)
	recorder = httptest.NewRecorder()
	f.handler.ReleasePayment(recorder, httptest.NewRequest(http.MethodPost, "/api/orders/not-a-uuid/release", nil), f.buyer.ID)
	assertHandlerStatus(t, recorder, http.StatusBadRequest)
	recorder = httptest.NewRecorder()
	f.handler.ReleasePayment(recorder, httptest.NewRequest(http.MethodPost, "/api/orders/"+uuid.New().String()+"/release", nil), f.buyer.ID)
	assertHandlerStatus(t, recorder, http.StatusNotFound)
}
