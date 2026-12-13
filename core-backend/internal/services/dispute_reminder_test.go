package services

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// openOnly opens a dispute and leaves it collecting evidence.
func (f *returnFixture) openOnly(t *testing.T, issue string) *db.Dispute {
	t.Helper()
	if _, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", testProof(f.seller.ID, "7518")); err != nil {
		t.Fatalf("ship: %v", err)
	}
	d, err := f.disputes.OpenDispute(f.ctx, f.buyer.ID, OpenDisputeInput{OrderID: f.order.ID, IssueType: issue})
	if err != nil {
		t.Fatalf("OpenDispute: %v", err)
	}
	return d
}

func TestOpeningADisputeTellsTheBuyerOnly(t *testing.T) {
	for _, tc := range []struct{ issue, label string }{{"not_as_described", "Not as described"}, {IssueNotReceived, "Never arrived"}} {
		f := newReturnFixture(t)
		events := recordEvents(f)
		d := f.openOnly(t, tc.issue)

		started := eventsOfKind(events(), EventDisputeStarted)
		if len(started) != 1 || started[0].UserID != f.buyer.ID {
			t.Fatalf("%s: dispute_started events = %+v, want one to the buyer", tc.issue, started)
		}
		ev := started[0]
		if ev.ExpiresAt == nil || !ev.ExpiresAt.Equal(*d.EvidenceDeadline) || ev.Reason != tc.label || ev.Text != tc.issue {
			t.Fatalf("%s: event = %+v, want the deadline, label and issue type", tc.issue, ev)
		}
		if got := eventsOfKind(events(), EventDisputeOpened); len(got) != 0 {
			t.Fatalf("%s: the seller was told before the evidence was in: %+v", tc.issue, got)
		}
	}
}

func TestEvidenceReminderGoesOnceWhenDue(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	d := f.openOnly(t, "not_as_described")
	deadline := *d.EvidenceDeadline
	due := func() []Event { return eventsOfKind(events(), EventDisputeEvidenceDue) }

	if n := f.disputes.RemindEvidenceDue(deadline.Add(-EvidenceReminderLead - time.Minute)); n != 0 || len(due()) != 0 {
		t.Fatalf("reminded too early: %d, %+v", n, due())
	}
	if n := f.disputes.RemindEvidenceDue(deadline.Add(-EvidenceReminderLead + time.Minute)); n != 1 {
		t.Fatalf("reminders = %d, want 1", n)
	}
	got := due()
	if len(got) != 1 || got[0].UserID != f.buyer.ID || got[0].ExpiresAt == nil || !got[0].ExpiresAt.Equal(deadline) {
		t.Fatalf("reminder events = %+v, want one to the buyer with the deadline", got)
	}

	// Not twice, however often the worker runs.
	if n := f.disputes.RemindEvidenceDue(deadline.Add(-time.Hour)); n != 0 || len(due()) != 1 {
		t.Fatalf("second run sent another: %d, %d events", n, len(due()))
	}

	// Not after a save and restore of the dispute state either.
	f.disputes.Mu.RLock()
	raw, err := json.Marshal(f.disputes.DisputesByID[d.ID])
	f.disputes.Mu.RUnlock()
	if err != nil {
		t.Fatal(err)
	}
	var restored db.Dispute
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if restored.EvidenceReminderSentAt == nil {
		t.Fatal("the reminder marker didn't survive the round trip")
	}
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID = map[uuid.UUID]*db.Dispute{restored.ID: &restored}
	f.disputes.Mu.Unlock()
	if n := f.disputes.RemindEvidenceDue(deadline.Add(-time.Minute)); n != 0 || len(due()) != 1 {
		t.Fatalf("reminded again after a restore: %d, %d events", n, len(due()))
	}
}

func TestEvidenceReminderSkipsWhatDoesNotNeedIt(t *testing.T) {
	t.Run("evidence already added", func(t *testing.T) {
		f := newReturnFixture(t)
		events := recordEvents(f)
		d := f.openOnly(t, "not_as_described")
		if _, err := f.disputes.SubmitEvidence(f.ctx, d.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: "dispute_evidence/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"}); err != nil {
			t.Fatal(err)
		}
		if n := f.disputes.RemindEvidenceDue(d.EvidenceDeadline.Add(-time.Hour)); n != 0 || len(eventsOfKind(events(), EventDisputeEvidenceDue)) != 0 {
			t.Fatalf("reminded a buyer who already added evidence: %d", n)
		}
	})
	t.Run("not received", func(t *testing.T) {
		f := newReturnFixture(t)
		events := recordEvents(f)
		d := f.openOnly(t, IssueNotReceived)
		if n := f.disputes.RemindEvidenceDue(d.EvidenceDeadline.Add(-time.Hour)); n != 0 || len(eventsOfKind(events(), EventDisputeEvidenceDue)) != 0 {
			t.Fatalf("reminded a not-received dispute, which needs no evidence: %d", n)
		}
	})
	t.Run("after the deadline", func(t *testing.T) {
		f := newReturnFixture(t)
		events := recordEvents(f)
		d := f.openOnly(t, "not_as_described")
		if n := f.disputes.RemindEvidenceDue(d.EvidenceDeadline.Add(time.Minute)); n != 0 || len(eventsOfKind(events(), EventDisputeEvidenceDue)) != 0 {
			t.Fatalf("reminded after the deadline: %d", n)
		}
	})
}
