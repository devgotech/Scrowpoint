package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// The ruling takes a courierWaive choice: not charging the courier cost needs
// a written reason; the default (no field) charges it.
func TestVerdictCourierCostWaiverNeedsAReason(t *testing.T) {
	auth := services.NewAuthService()
	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	escrow := services.NewEscrowService(orders, auth)
	disputes := services.NewDisputeService(orders, escrow, auth)
	admin := NewAdminHandler(disputes, nil, &MediaHandler{})
	url := "/api/admin/disputes/" + uuid.NewString() + "/verdict"

	post := func(body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		admin.IssueVerdict(recorder, httptest.NewRequest(http.MethodPost, url, strings.NewReader(body)), uuid.New(), db.RoleAdmin)
		return recorder
	}
	rejected := post(`{"outcome":"refund_buyer","notes":"Not as described","waiveCourierCost":true,"courierWaiveReason":"short"}`)
	assertHandlerStatus(t, rejected, http.StatusBadRequest)
	if !strings.Contains(rejected.Body.String(), "courier cost") {
		t.Errorf("body = %s", rejected.Body.String())
	}
	assertHandlerStatus(t, post(`{"outcome":"refund_buyer","notes":"Not as described","waiveCourierCost":true}`), http.StatusBadRequest)
	// A valid waiver, or none at all, passes the check (the dispute doesn't exist here).
	assertHandlerStatus(t, post(`{"outcome":"refund_buyer","notes":"Not as described","waiveCourierCost":true,"courierWaiveReason":"The courier damaged the box"}`), http.StatusNotFound)
	assertHandlerStatus(t, post(`{"outcome":"refund_buyer","notes":"Not as described"}`), http.StatusNotFound)
}

// The buyer and seller never get the courier cost choice or its reason.
func TestForPartyClearsTheCourierCostChoice(t *testing.T) {
	d := &db.Dispute{RulingCourierWaived: true, RulingCourierCharge: true, RulingCourierWaiveReason: "The courier damaged the box"}
	out := forParty(d)
	if out.RulingCourierWaived || out.RulingCourierCharge || out.RulingCourierWaiveReason != "" {
		t.Fatalf("party view = %+v", out)
	}
	if !d.RulingCourierWaived {
		t.Error("the stored dispute was changed")
	}
}
