package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type shipStep func(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string)

func callShipStep(step shipStep, userID uuid.UUID, rawID, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	step(rec, httptest.NewRequest(http.MethodPost, "/api/orders/"+rawID+"/"+path, strings.NewReader(body)), userID, rawID)
	return rec
}

func TestShipDeadlineRoutes(t *testing.T) {
	f := newShipFixture(t)
	id := f.order.ID.String()
	disputes := NewDisputeHandler(services.NewDisputeService(f.orders, f.handler.escrowService, f.auth))

	steps := []struct {
		name   string
		step   shipStep
		user   uuid.UUID
		path   string
		body   string
		status int
		before func()
	}{
		{"extension: bad reason", f.handler.RequestShipExtension, f.seller.ID, "ship-extension", `{"reason":"bored"}`, http.StatusBadRequest, nil},
		{"extension: buyer", f.handler.RequestShipExtension, f.buyer.ID, "ship-extension", `{"reason":"holiday"}`, http.StatusForbidden, nil},
		{"extension: seller", f.handler.RequestShipExtension, f.seller.ID, "ship-extension", `{"reason":"holiday"}`, http.StatusOK, nil},
		{"extension: again", f.handler.RequestShipExtension, f.seller.ID, "ship-extension", `{"reason":"holiday"}`, http.StatusConflict, nil},
		{"answer: no answer", f.handler.AnswerShipExtension, f.buyer.ID, "ship-extension/answer", `{}`, http.StatusBadRequest, nil},
		{"answer: seller", f.handler.AnswerShipExtension, f.seller.ID, "ship-extension/answer", `{"accept":true}`, http.StatusForbidden, nil},
		{"answer: buyer", f.handler.AnswerShipExtension, f.buyer.ID, "ship-extension/answer", `{"accept":false}`, http.StatusOK, nil},
		{"cancel: before the deadline", f.handler.ShipCancel, f.buyer.ID, "ship-cancel", ``, http.StatusConflict, nil},
		{"cancel: seller", f.handler.ShipCancel, f.seller.ID, "ship-cancel", ``, http.StatusForbidden, func() {
			// The deadline passed.
			f.orders.Mu.Lock()
			o := f.orders.OrdersByID[f.order.ID]
			paid, shipBy := time.Now().Add(-80*time.Hour), time.Now().Add(-8*time.Hour)
			o.PaidAt, o.ShipBy = &paid, &shipBy
			f.orders.Mu.Unlock()
		}},
		{"cancel: buyer", f.handler.ShipCancel, f.buyer.ID, "ship-cancel", ``, http.StatusOK, nil},
		{"object: bad date", f.handler.ObjectToShipCancel, f.seller.ID, "ship-cancel/object", `{"photoKeys":["` + testProofKey(f.seller.ID) + `"],"courierDate":"yesterday"}`, http.StatusBadRequest, nil},
		{"object: dated after the cancel", f.handler.ObjectToShipCancel, f.seller.ID, "ship-cancel/object",
			`{"photoKeys":["` + testProofKey(f.seller.ID) + `"],"courierDate":"` + time.Now().Add(-time.Hour).UTC().Format(time.RFC3339) + `"}`, http.StatusConflict, func() {
				// The cancel was 2 hours ago; the waybill says 1 hour ago.
				f.orders.Mu.Lock()
				o := f.orders.OrdersByID[f.order.ID]
				c := *o.ShipCancel
				c.StartedAt = time.Now().Add(-2 * time.Hour)
				o.ShipCancel = &c
				f.orders.Mu.Unlock()
			}},
		{"object: no photo", f.handler.ObjectToShipCancel, f.seller.ID, "ship-cancel/object",
			`{"courierDate":"` + time.Now().Add(-5*time.Hour).UTC().Format(time.RFC3339) + `"}`, http.StatusBadRequest, nil},
		{"object: buyer", f.handler.ObjectToShipCancel, f.buyer.ID, "ship-cancel/object",
			`{"photoKeys":["` + testProofKey(f.buyer.ID) + `"],"courierDate":"` + time.Now().Add(-5*time.Hour).UTC().Format(time.RFC3339) + `"}`, http.StatusForbidden, nil},
		{"dispute: before proof", disputes.DisputeShipProof, f.buyer.ID, "ship-cancel/dispute", ``, http.StatusConflict, nil},
		{"object: seller", f.handler.ObjectToShipCancel, f.seller.ID, "ship-cancel/object",
			`{"photoKeys":["` + testProofKey(f.seller.ID) + `"],"courierDate":"` + time.Now().Add(-5*time.Hour).UTC().Format(time.RFC3339) + `","carrier":"GIG","trackingNumber":"GIG-1"}`, http.StatusOK, nil},
		{"keep: after the proof", f.handler.KeepShipCancelledOrder, f.buyer.ID, "ship-cancel/keep", ``, http.StatusConflict, nil},
		{"dispute: seller", disputes.DisputeShipProof, f.seller.ID, "ship-cancel/dispute", ``, http.StatusForbidden, nil},
		{"dispute: buyer", disputes.DisputeShipProof, f.buyer.ID, "ship-cancel/dispute", `{"note":"The tracking number doesn't work"}`, http.StatusCreated, nil},
	}
	for _, s := range steps {
		if s.before != nil {
			s.before()
		}
		rec := callShipStep(s.step, s.user, id, s.path, s.body)
		if rec.Code != s.status {
			t.Fatalf("%s: status %d, want %d (%s)", s.name, rec.Code, s.status, rec.Body.String())
		}
	}
	if got := f.state(t); got != db.EscrowStateDisputed {
		t.Fatalf("state = %s, want disputed", got)
	}
}

func TestMarkShippedIsRefusedDuringACancel(t *testing.T) {
	f := newShipFixture(t)
	f.orders.Mu.Lock()
	o := f.orders.OrdersByID[f.order.ID]
	shipBy := time.Now().Add(-time.Hour)
	o.ShipBy = &shipBy
	f.orders.Mu.Unlock()
	if rec := callShipStep(f.handler.ShipCancel, f.buyer.ID, f.order.ID.String(), "ship-cancel", ``); rec.Code != http.StatusOK {
		t.Fatalf("cancel = %d %s", rec.Code, rec.Body.String())
	}
	rec := f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"GIG","trackingNumber":"GIG-2"}`)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "don't send it now") {
		t.Fatalf("ship during cancel = %d %s", rec.Code, rec.Body.String())
	}
	if rec := callShipStep(f.handler.KeepShipCancelledOrder, f.buyer.ID, f.order.ID.String(), "ship-cancel/keep", ``); rec.Code != http.StatusOK ||
		!strings.Contains(rec.Body.String(), `"escrowState":"inspection_period"`) {
		t.Fatalf("keep = %d %s", rec.Code, rec.Body.String())
	}
}
