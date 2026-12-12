package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func testReturnAddress() ReturnAddress {
	return ReturnAddress{Name: "Tunde Bakare", Phone: "0803 123 4567", Street: "14 Allen Avenue", City: "Ikeja", State: "Lagos", Note: "Or send it through Jibowu park, I'll collect"}
}

// giveAddress is the seller giving the return address.
func (f *returnFixture) giveAddress(t *testing.T, id uuid.UUID) {
	t.Helper()
	if _, err := f.disputes.SetReturnAddress(f.ctx, id, f.seller.ID, testReturnAddress()); err != nil {
		t.Fatalf("SetReturnAddress: %v", err)
	}
}

// accepted is a dispute whose seller accepted a return (no address yet).
func (f *returnFixture) accepted(t *testing.T) *db.Dispute {
	t.Helper()
	dispute := f.disputed(t)
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err != nil {
		t.Fatalf("Respond: %v", err)
	}
	return dispute
}

// startedReturn is a ruling's return that has just started, with the
// appeal window over (no address yet).
func startedRulingReturn(t *testing.T, f *returnFixture, fee bool) *db.Dispute {
	t.Helper()
	dispute := f.disputed(t)
	ruleRefund(t, f, dispute, DisputeVerdictInput{RefundFee: fee})
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	return dispute
}

func TestReturnStartsWaitingForTheSellersAddress(t *testing.T) {
	for _, ruled := range []bool{false, true} {
		t.Run(map[bool]string{false: "seller accepted", true: "ruling"}[ruled], func(t *testing.T) {
			f := newReturnFixture(t)
			events := recordEvents(f)
			before := time.Now()
			var dispute *db.Dispute
			if ruled {
				dispute = startedRulingReturn(t, f, false)
			} else {
				dispute = f.accepted(t)
			}
			d := f.dispute(t, dispute.ID)
			if d.ReturnStage != db.ReturnStageAwaitingReturn || d.ReturnDeadline != nil {
				t.Fatalf("stage %q deadline %v: the buyer's clock must not run before the address", d.ReturnStage, d.ReturnDeadline)
			}
			if d.ReturnAddressDueAt == nil || d.ReturnAddressDueAt.Before(before.Add(ReturnAddressWindow)) || d.ReturnAddressDueAt.After(time.Now().Add(ReturnAddressWindow)) {
				t.Fatalf("address due = %v, want 48h from the start", d.ReturnAddressDueAt)
			}
			kind := EventDisputeReturnAccepted
			if ruled {
				kind = EventDisputeReturnRequired
			}
			got := eventsOfKind(events(), kind)
			if len(got) == 0 || got[0].ExpiresAt != nil || got[0].AddressBy == nil || !got[0].AddressBy.Equal(*d.ReturnAddressDueAt) {
				t.Fatalf("%s events = %+v, want AddressBy and no ExpiresAt", kind, got)
			}
			// The buyer can't send it yet.
			_, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
				Carrier: "GIG", TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
			})
			if !errors.Is(err, ErrReturnAddressNotYet) {
				t.Fatalf("ship before the address: %v", err)
			}
			// The queue waits on the seller, due when the address is.
			if q := f.disputes.QueueSummary(f.ctx, &d); q.Stage != "Waiting for the seller's return address" || q.WaitingOn != WaitingOnSeller ||
				q.DueAt == nil || !q.DueAt.Equal(*d.ReturnAddressDueAt) {
				t.Fatalf("queue = %+v", q)
			}
			// Views carry when it's due and that there is none, never an address.
			check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
			if check.Dispute.ReturnAddressDueAt == nil || check.Dispute.HasReturnAddress {
				t.Fatalf("buyer's view = %+v", check.Dispute)
			}
			// Nothing expires against the buyer while there's no address, however long it takes.
			late := time.Now().Add(ReturnWindow + time.Hour)
			if n := f.disputes.ExpireReturnWindows(f.ctx, late); n != 0 {
				t.Fatalf("ExpireReturnWindows closed %d returns waiting for the address", n)
			}
			if d := f.dispute(t, dispute.ID); d.Status != db.DisputeStatusAdminMediation || d.ReturnMissedAt != nil || f.state(t) != db.EscrowStateDisputed {
				t.Fatalf("after the 72h passed with no address: %+v, order %s", d, f.state(t))
			}
		})
	}
}

func TestGivingTheAddressStartsTheBuyersClock(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := f.accepted(t)

	before := time.Now()
	view, err := f.disputes.SetReturnAddress(f.ctx, dispute.ID, f.seller.ID, testReturnAddress())
	if err != nil {
		t.Fatal(err)
	}
	if view.Address == nil || view.Address.Phone != "08031234567" || view.Address.Note == "" || !view.CanChange {
		t.Fatalf("view = %+v", view)
	}
	d := f.dispute(t, dispute.ID)
	if d.ReturnDeadline == nil || d.ReturnDeadline.Before(before.Add(ReturnWindow)) {
		t.Fatalf("deadline = %v, want 72h from the address", d.ReturnDeadline)
	}
	ready := eventsOfKind(events(), EventDisputeReturnAddressReady)
	if len(ready) != 1 || ready[0].UserID != f.buyer.ID || ready[0].ExpiresAt == nil || !ready[0].ExpiresAt.Equal(*d.ReturnDeadline) {
		t.Fatalf("ready events = %+v", ready)
	}
	// The address is in no event, dispute, view or timeline.
	for _, v := range []any{ready[0].Text, ready[0].Item, d, f.disputes.DisputeForParty(f.ctx, f.order.ID, f.buyer.ID)} {
		if s := jsonOf(t, v); strings.Contains(s, "Allen Avenue") || strings.Contains(s, "08031234567") {
			t.Fatalf("the address leaked: %s", s)
		}
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	if s := jsonOf(t, timeline); strings.Contains(s, "Allen Avenue") {
		t.Fatal("the address is on the timeline")
	}
	if check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.seller.ID, db.RoleSeller); !check.Dispute.HasReturnAddress {
		t.Fatal("hasReturnAddress is false after the seller gave it")
	}

	// The max rule: a correction never shortens the buyer's time.
	f.disputes.Mu.Lock()
	far := time.Now().Add(100 * time.Hour)
	f.disputes.DisputesByID[dispute.ID].ReturnDeadline = &far
	f.disputes.Mu.Unlock()
	f.giveAddress(t, dispute.ID)
	if d := f.dispute(t, dispute.ID); !d.ReturnDeadline.Equal(far) {
		t.Fatalf("a correction moved the deadline from %v to %v", far, d.ReturnDeadline)
	}
	if changed := eventsOfKind(events(), EventDisputeReturnAddressReady); len(changed) != 2 || changed[1].Reason != "changed" {
		t.Fatalf("change events = %+v", changed)
	}
	// A return already running on an old deadline that is shorter gets 72h from now.
	f.disputes.Mu.Lock()
	soon := time.Now().Add(time.Hour)
	f.disputes.DisputesByID[dispute.ID].ReturnDeadline = &soon
	f.disputes.Mu.Unlock()
	before = time.Now()
	f.giveAddress(t, dispute.ID)
	if d := f.dispute(t, dispute.ID); d.ReturnDeadline.Before(before.Add(ReturnWindow)) {
		t.Fatalf("deadline = %v, want at least 72h from now", d.ReturnDeadline)
	}

	// Now the buyer can send it; after that the address can't change.
	f.shipBack(t, dispute.ID)
	if _, err := f.disputes.SetReturnAddress(f.ctx, dispute.ID, f.seller.ID, testReturnAddress()); !errors.Is(err, ErrReturnAddressClosed) {
		t.Fatalf("change after sending: %v", err)
	}
}

func TestReturnAddressValidation(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.accepted(t)
	long := strings.Repeat("a", MaxReturnAddressNote+1)
	for name, in := range map[string]ReturnAddress{
		"no name":   {Phone: "08031234567", Street: "1 Road", City: "Ikeja", State: "Lagos"},
		"bad phone": {Name: "Tunde", Phone: "12345", Street: "1 Road", City: "Ikeja", State: "Lagos"},
		"no street": {Name: "Tunde", Phone: "08031234567", City: "Ikeja", State: "Lagos"},
		"no city":   {Name: "Tunde", Phone: "08031234567", Street: "1 Road", State: "Lagos"},
		"no state":  {Name: "Tunde", Phone: "08031234567", Street: "1 Road", City: "Ikeja"},
		"long note": {Name: "Tunde", Phone: "08031234567", Street: "1 Road", City: "Ikeja", State: "Lagos", Note: long},
		"control":   {Name: "Tunde\x00", Phone: "08031234567", Street: "1 Road", City: "Ikeja", State: "Lagos"},
	} {
		if _, err := f.disputes.SetReturnAddress(f.ctx, dispute.ID, f.seller.ID, in); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if f.disputes.HasReturnAddress(dispute.ID) {
		t.Fatal("an invalid address was kept")
	}
	if d := f.dispute(t, dispute.ID); d.ReturnDeadline != nil {
		t.Fatal("an invalid address started the clock")
	}
}

func TestReturnAddressWhoMaySetAndRead(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	admin := f.staff(t, "ra-admin@example.com", db.RoleAdmin, 0)
	assigned := f.staff(t, "ra-m1@example.com", db.RoleMediator, 0)
	other := f.staff(t, "ra-m2@example.com", db.RoleMediator, 0)
	if _, err := f.disputes.AssignDispute(f.ctx, dispute.ID, assigned.ID); err != nil {
		t.Fatal(err)
	}
	now := time.Now()

	// Before the return starts: the seller can't give one, the buyer sees none.
	if _, err := f.disputes.SetReturnAddress(f.ctx, dispute.ID, f.seller.ID, testReturnAddress()); !errors.Is(err, ErrReturnAddressClosed) {
		t.Fatalf("set before the return: %v", err)
	}
	if _, err := f.disputes.ReturnAddressFor(f.ctx, dispute.ID, f.buyer.ID, db.RoleBuyer, now); !errors.Is(err, ErrNoReturnAddressHere) {
		t.Fatalf("buyer before the return: %v", err)
	}

	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err != nil {
		t.Fatal(err)
	}
	// Only the seller may set it.
	for name, u := range map[string]uuid.UUID{"buyer": f.buyer.ID, "stranger": f.stranger.ID, "admin": admin.ID} {
		if _, err := f.disputes.SetReturnAddress(f.ctx, dispute.ID, u, testReturnAddress()); !errors.Is(err, ErrNotDisputeParty) {
			t.Errorf("%s set it: %v", name, err)
		}
	}
	// Started, no address yet: the buyer sees it's due.
	v, err := f.disputes.ReturnAddressFor(f.ctx, dispute.ID, f.buyer.ID, db.RoleBuyer, now)
	if err != nil || v.Address != nil || v.DueAt == nil || v.CanChange {
		t.Fatalf("buyer before the address: %+v, %v", v, err)
	}
	f.giveAddress(t, dispute.ID)

	for _, c := range []struct {
		name   string
		user   uuid.UUID
		role   db.UserRole
		viewer string
	}{
		{"buyer", f.buyer.ID, db.RoleBuyer, "buyer"},
		{"seller", f.seller.ID, db.RoleSeller, "seller"},
		{"admin", admin.ID, db.RoleAdmin, "staff"},
		{"assigned mediator", assigned.ID, db.RoleMediator, "staff"},
	} {
		v, err := f.disputes.ReturnAddressFor(f.ctx, dispute.ID, c.user, c.role, now)
		if err != nil || v.Address == nil || v.Address.Street != "14 Allen Avenue" || v.Viewer != c.viewer {
			t.Errorf("%s: %+v, %v", c.name, v, err)
		}
		if err == nil && v.CanChange != (c.viewer == "seller") {
			t.Errorf("%s canChange = %v", c.name, v.CanChange)
		}
	}
	for name, c := range map[string]struct {
		user uuid.UUID
		role db.UserRole
	}{
		"stranger":         {f.stranger.ID, db.RoleBuyer},
		"other mediator":   {other.ID, db.RoleMediator},
		"unknown dispute":  {f.buyer.ID, db.RoleBuyer},
		"nobody signed in": {uuid.Nil, db.RoleBuyer},
	} {
		id := dispute.ID
		if name == "unknown dispute" {
			id = uuid.New()
		}
		if _, err := f.disputes.ReturnAddressFor(f.ctx, id, c.user, c.role, now); !errors.Is(err, ErrDisputeNotFound) {
			t.Errorf("%s: %v, want not found", name, err)
		}
	}
}

func TestReturnAddressReminderGoesOnce(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := f.accepted(t)
	due := *f.dispute(t, dispute.ID).ReturnAddressDueAt

	if n := f.disputes.RemindReturnAddresses(due.Add(-ReturnAddressReminderLead - time.Minute)); n != 0 {
		t.Fatalf("reminded %d too early", n)
	}
	if n := f.disputes.RemindReturnAddresses(due.Add(-ReturnAddressReminderLead + time.Minute)); n != 1 {
		t.Fatalf("reminded %d, want 1", n)
	}
	f.disputes.SweepDisputes(f.ctx, due.Add(-time.Hour))
	got := eventsOfKind(events(), EventDisputeReturnAddressDue)
	if len(got) != 1 || got[0].UserID != f.seller.ID || got[0].ExpiresAt == nil || !got[0].ExpiresAt.Equal(due) {
		t.Fatalf("reminders = %+v, want one to the seller", got)
	}

	// No reminder once the address is in.
	f2 := newReturnFixture(t)
	events2 := recordEvents(f2)
	d2 := f2.accepted(t)
	f2.giveAddress(t, d2.ID)
	due2 := *f2.dispute(t, d2.ID).ReturnAddressDueAt
	f2.disputes.SweepDisputes(f2.ctx, due2.Add(-time.Hour))
	if got := eventsOfKind(events2(), EventDisputeReturnAddressDue); len(got) != 0 {
		t.Fatalf("reminded a seller who gave the address: %+v", got)
	}
}

func TestNoAddressRefundsTheBuyerWithoutTheReturn(t *testing.T) {
	t.Run("seller accepted", func(t *testing.T) {
		f := newReturnFixture(t)
		events := recordEvents(f)
		dispute := f.accepted(t)
		due := *f.dispute(t, dispute.ID).ReturnAddressDueAt

		f.disputes.SweepDisputes(f.ctx, due.Add(-time.Minute))
		if f.state(t) != db.EscrowStateDisputed {
			t.Fatal("refunded before the seller's 48 hours ran out")
		}
		f.disputes.SweepDisputes(f.ctx, due.Add(time.Minute))
		order := f.orders.OrdersByID[f.order.ID]
		if order.EscrowState != db.EscrowStateRefunded || order.RefundIncludesFee || order.BuyerRefundAmount != db.RoundToKobo(order.SellerAmount()) {
			t.Fatalf("order %s refund %v fee %v, want the item price and delivery", order.EscrowState, order.BuyerRefundAmount, order.RefundIncludesFee)
		}
		d := f.dispute(t, dispute.ID)
		if d.Status != db.DisputeStatusResolved || d.ReturnAddressMissedAt == nil || d.RulingNoReturnReason != ReturnAddressMissedReason ||
			d.RulingSettledAt == nil || d.MediationOutcome == nil || *d.MediationOutcome != db.MediationOutcomeRefundBuyer {
			t.Fatalf("dispute = %+v", d)
		}
		missed := eventsOfKind(events(), EventDisputeReturnAddressMissed)
		if len(missed) != 2 {
			t.Fatalf("missed events = %+v, want both sides", missed)
		}
		timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
		if !timelineHas(timeline, "RETURN_ADDRESS_MISSED") {
			t.Fatal("no timeline line for the missed address")
		}
		// A later sweep doesn't pay again or restart the return.
		f.disputes.SweepDisputes(f.ctx, due.Add(time.Hour))
		if d := f.dispute(t, dispute.ID); d.ReturnStage != "" || d.Status != db.DisputeStatusResolved {
			t.Fatalf("second sweep: %+v", d)
		}
	})
	for _, fee := range []bool{false, true} {
		t.Run(map[bool]string{false: "ruling, item price", true: "ruling, with our fee"}[fee], func(t *testing.T) {
			f := newReturnFixture(t)
			dispute := startedRulingReturn(t, f, fee)
			due := *f.dispute(t, dispute.ID).ReturnAddressDueAt
			f.disputes.SweepDisputes(f.ctx, due.Add(time.Minute))
			order := f.orders.OrdersByID[f.order.ID]
			want := order.SellerAmount()
			if fee {
				want = order.TotalAmount
			}
			if order.EscrowState != db.EscrowStateRefunded || order.BuyerRefundAmount != db.RoundToKobo(want) || order.RefundIncludesFee != fee {
				t.Fatalf("order %s refund %v fee %v, want %v", order.EscrowState, order.BuyerRefundAmount, order.RefundIncludesFee, want)
			}
			d := f.dispute(t, dispute.ID)
			if d.RulingNoReturnReason != ReturnAddressMissedReason || d.ReturnAddressMissedAt == nil || d.ReturnMissedAt != nil {
				t.Fatalf("dispute = %+v", d)
			}
		})
	}
	t.Run("address given in time", func(t *testing.T) {
		f := newReturnFixture(t)
		dispute := f.accepted(t)
		f.giveAddress(t, dispute.ID)
		due := *f.dispute(t, dispute.ID).ReturnAddressDueAt
		f.disputes.SweepDisputes(f.ctx, due.Add(time.Minute))
		if f.state(t) != db.EscrowStateDisputed {
			t.Fatalf("order = %s: refunded although the seller gave the address", f.state(t))
		}
	})
}

func timelineHas(items []DisputeTimelineItem, action string) bool {
	for _, item := range items {
		if item.Action == action {
			return true
		}
	}
	return false
}

func TestReturnAddressesAreSweptAndForgotten(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.accepted(t)
	f.giveAddress(t, dispute.ID)
	now := time.Now()

	// Saved with the disputes, never inside one.
	f.disputes.Mu.RLock()
	state := jsonOf(t, disputeState{f.disputes.DisputesByID, f.disputes.EvidenceByDsp, f.disputes.AppealsByDsp, f.disputes.Timelines, f.disputes.returnAddr})
	inDispute := jsonOf(t, f.disputes.DisputesByID)
	f.disputes.Mu.RUnlock()
	if !strings.Contains(state, "Allen Avenue") || strings.Contains(inDispute, "Allen Avenue") {
		t.Fatal("the address must be saved beside the disputes, not in them")
	}
	var restored disputeState
	if err := json.Unmarshal([]byte(state), &restored); err != nil || restored.ReturnAddresses[dispute.ID] == nil {
		t.Fatalf("restore: %v", err)
	}

	// While the case is open it stays, however old.
	if n := f.disputes.SweepReturnAddresses(now.Add(ShipToKeepAfterEnd + 24*time.Hour)); n != 0 {
		t.Fatalf("swept %d while the order is still going", n)
	}
	// The order ends; 14 days later it goes.
	f.shipBack(t, dispute.ID)
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}); err != nil {
		t.Fatal(err)
	}
	if n := f.disputes.SweepReturnAddresses(time.Now().Add(ShipToKeepAfterEnd - time.Hour)); n != 0 {
		t.Fatalf("swept %d before 14 days", n)
	}
	if _, err := f.disputes.ReturnAddressFor(f.ctx, dispute.ID, f.seller.ID, db.RoleSeller, time.Now().Add(ShipToKeepAfterEnd+time.Hour)); !errors.Is(err, ErrNoReturnAddressHere) {
		t.Fatalf("read after 14 days: %v", err)
	}
	if n := f.disputes.SweepReturnAddresses(time.Now().Add(ShipToKeepAfterEnd + time.Hour)); n != 1 || f.disputes.HasReturnAddress(dispute.ID) {
		t.Fatalf("swept %d after 14 days", n)
	}

	// The seller deleting their account forgets theirs.
	g := newReturnFixture(t)
	d := g.accepted(t)
	g.giveAddress(t, d.ID)
	g.disputes.ForgetReturnAddressesOf(g.buyer.ID)
	if !g.disputes.HasReturnAddress(d.ID) {
		t.Fatal("the buyer's deletion removed the seller's address")
	}
	g.disputes.ForgetReturnAddressesOf(g.seller.ID)
	if g.disputes.HasReturnAddress(d.ID) {
		t.Fatal("the seller's deletion kept their address")
	}
}

// Staff can give the seller more time for the return address once, with a
// reason. The buyer's clock doesn't start, both sides are told, and only
// staff who can handle the case may do it.
func TestStaffExtendReturnAddressDeadlineOnce(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.accepted(t)
	events := recordEvents(f)
	staff := uuid.New()
	in := ExtendReturnAddressInput{Reason: "Seller is travelling and asked by phone"}

	f.disputes.Mu.RLock()
	before := *f.disputes.DisputesByID[dispute.ID].ReturnAddressDueAt
	f.disputes.Mu.RUnlock()

	// Not staff, the order's own seller, or a mediator not on the case: refused.
	for name, try := range map[string]func() error{
		"buyer role":          func() error { _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, f.buyer.ID, db.RoleBuyer, in); return err },
		"seller as admin":     func() error { _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, f.seller.ID, db.RoleAdmin, in); return err },
		"unassigned mediator": func() error { _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, staff, db.RoleMediator, in); return err },
	} {
		if err := try(); err == nil {
			t.Fatalf("%s: extension allowed", name)
		}
	}
	if _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, staff, db.RoleAdmin, ExtendReturnAddressInput{Reason: "no"}); !errors.Is(err, ErrExtensionReason) {
		t.Fatalf("short reason: err = %v", err)
	}
	if _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, staff, db.RoleAdmin, ExtendReturnAddressInput{Reason: in.Reason, Hours: 200}); !errors.Is(err, ErrExtensionHours) {
		t.Fatalf("too long: err = %v", err)
	}

	got, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, staff, db.RoleAdmin, in)
	if err != nil {
		t.Fatalf("extend: %v", err)
	}
	if got.ReturnAddressDueAt == nil || !got.ReturnAddressDueAt.Equal(before.Add(DefaultReturnAddressExtension)) {
		t.Fatalf("due = %v, want %v", got.ReturnAddressDueAt, before.Add(DefaultReturnAddressExtension))
	}
	if got.ReturnDeadline != nil {
		t.Fatalf("the buyer's clock started: %v", got.ReturnDeadline)
	}
	if got.ReturnAddressExtendedAt == nil || got.Staff == nil || got.Staff.ReturnAddressExtensionReason != in.Reason ||
		got.Staff.ReturnAddressExtendedBy == nil || *got.Staff.ReturnAddressExtendedBy != staff {
		t.Fatalf("extension not recorded: %+v / %+v", got.ReturnAddressExtendedAt, got.Staff)
	}
	sent := eventsOfKind(events(), EventDisputeReturnAddressExtended)
	if len(sent) != 2 || sent[0].ExpiresAt == nil || !sent[0].ExpiresAt.Equal(*got.ReturnAddressDueAt) || sent[0].UserID == sent[1].UserID {
		t.Fatalf("extended events = %+v", sent)
	}

	// Once only.
	if _, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, staff, db.RoleAdmin, in); !errors.Is(err, ErrReturnAddressExtended) {
		t.Fatalf("second extension: err = %v", err)
	}

	// The old deadline no longer refunds the buyer; the new one does.
	if f.disputes.ForfeitMissingReturnAddresses(before.Add(time.Minute)) {
		t.Fatal("forfeited at the old deadline")
	}
	if !f.disputes.ForfeitMissingReturnAddresses(got.ReturnAddressDueAt.Add(time.Minute)) {
		t.Fatal("not forfeited at the new deadline")
	}
}

// Once the seller has given the address there's nothing to extend.
func TestExtendReturnAddressNeedsAWait(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.accepted(t)
	f.giveAddress(t, dispute.ID)
	_, err := f.disputes.ExtendReturnAddressDeadline(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin, ExtendReturnAddressInput{Reason: "Seller asked for more time"})
	if !errors.Is(err, ErrNoReturnAddressWait) {
		t.Fatalf("err = %v", err)
	}
}
