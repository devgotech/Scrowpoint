package services

import (
	"testing"
	"time"
)

func TestBuyerIsToldWhenTheSellerAcceptsAReturnAndSellerWhenItShips(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	f.returning(t)

	accepted := eventsOfKind(events(), EventDisputeReturnAccepted)
	if len(accepted) != 1 || accepted[0].UserID != f.buyer.ID || accepted[0].AddressBy == nil || accepted[0].ExpiresAt != nil {
		t.Fatalf("return_accepted = %+v, want one to the buyer with when the return address is due", accepted)
	}
	if left := time.Until(*accepted[0].AddressBy); left < 47*time.Hour || left > ReturnAddressWindow {
		t.Fatalf("address due in %v, want about 48 hours", left)
	}
	ready := eventsOfKind(events(), EventDisputeReturnAddressReady)
	if len(ready) != 1 || ready[0].UserID != f.buyer.ID || ready[0].ExpiresAt == nil {
		t.Fatalf("return_address_ready = %+v, want one to the buyer with a deadline", ready)
	}
	if left := time.Until(*ready[0].ExpiresAt); left < 71*time.Hour || left > ReturnWindow {
		t.Fatalf("return deadline in %v, want about 72 hours", left)
	}
	shipped := eventsOfKind(events(), EventDisputeReturnShipped)
	if len(shipped) != 1 || shipped[0].UserID != f.seller.ID || shipped[0].Text != "RET-1" || shipped[0].Item != "GIG" {
		t.Fatalf("return_shipped = %+v, want one to the seller with the courier and tracking", shipped)
	}
	if got := eventsOfKind(events(), EventDisputeContested); len(got) != 0 {
		t.Fatalf("contested events = %d on an accepted return", len(got))
	}
}

func TestBothSidesAreToldWhenTheSellerContests(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := f.disputed(t)
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
		Decision: DecisionContest, Notes: "The phone left here with 92% battery health; the photos show it.",
	}); err != nil {
		t.Fatalf("Respond: %v", err)
	}
	contested := eventsOfKind(events(), EventDisputeContested)
	if len(contested) != 2 {
		t.Fatalf("contested events = %d, want 2", len(contested))
	}
	to := map[string]bool{contested[0].UserID.String(): true, contested[1].UserID.String(): true}
	if !to[f.buyer.ID.String()] || !to[f.seller.ID.String()] {
		t.Fatalf("contested went to %v, want the buyer and the seller", to)
	}
	if got := eventsOfKind(events(), EventDisputeReturnAccepted); len(got) != 0 {
		t.Fatalf("return_accepted events = %d on a contested dispute", len(got))
	}
}
