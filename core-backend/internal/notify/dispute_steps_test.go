package notify

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

func TestDisputeStepEmails(t *testing.T) {
	at := time.Now().Add(72 * time.Hour)
	order := testOrder(db.EscrowStateDisputed)
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventDisputeContested, Order: order, UserID: buyerID},
			map[string][]string{"ada@example.com": {"dispute_sent_to_mediator"}}},
		{services.Event{Kind: services.EventDisputeContested, Order: order, UserID: sellerID},
			map[string][]string{"tunde@example.com": {"dispute_sent_to_mediator"}}},
		{services.Event{Kind: services.EventDisputeResponseMissed, Order: order, UserID: sellerID},
			map[string][]string{"tunde@example.com": {"dispute_sent_to_mediator"}}},
		{services.Event{Kind: services.EventDisputeReturnAccepted, Order: order, UserID: buyerID, ExpiresAt: &at},
			map[string][]string{"ada@example.com": {"dispute_return"}}},
		{services.Event{Kind: services.EventDisputeReturnShipped, Order: order, UserID: sellerID, Item: "GIG", Text: "RET-1"},
			map[string][]string{"tunde@example.com": {"dispute_return_shipped"}}},
		// Wrong recipient: nothing is sent.
		{services.Event{Kind: services.EventDisputeReturnAccepted, Order: order, UserID: sellerID, ExpiresAt: &at}, map[string][]string{}},
		{services.Event{Kind: services.EventDisputeReturnShipped, Order: order, UserID: buyerID, Text: "RET-1"}, map[string][]string{}},
	}
	for _, tc := range cases {
		t.Run(string(tc.ev.Kind), func(t *testing.T) {
			mailer := &fakeMailer{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
			n.Handle(tc.ev)
			n.Wait()
			got := mailer.byRecipient()
			if len(got) == 0 && len(tc.want) == 0 {
				return
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("emails = %v, want %v", got, tc.want)
			}
		})
	}

	notices := inAppNotices(services.Event{Kind: services.EventDisputeReturnShipped, Order: order, UserID: sellerID, Text: "RET-1"})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "RET-1") {
		t.Errorf("return shipped notice = %+v", notices)
	}
	notices = inAppNotices(services.Event{Kind: services.EventDisputeContested, Order: order, UserID: buyerID})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "seller disagreed") {
		t.Errorf("contested notice = %+v", notices)
	}
}

func TestOnlyTheAskedSideIsToldWhenAMediatorAsksForMore(t *testing.T) {
	due := time.Date(2026, 12, 11, 15, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	ask := "A screenshot of Settings > Battery > Battery Health"
	for _, tc := range []struct {
		name string
		to   uuid.UUID
		mail string
	}{
		{"buyer", buyerID, "ada@example.com"},
		{"seller", sellerID, "tunde@example.com"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(services.Event{Kind: services.EventDisputeEvidenceRequested, Order: order, UserID: tc.to, Reason: "Not as described", Text: ask, ExpiresAt: &due})
			n.Wait()
			got := mailer.byRecipient()
			if len(got) != 1 || strings.Join(got[tc.mail], ",") != "dispute_evidence_requested" {
				t.Fatalf("emails = %v, want dispute_evidence_requested to %s only", got, tc.mail)
			}
			if len(inApp.notices) != 1 || inApp.notices[0].userID != tc.to ||
				!strings.Contains(inApp.notices[0].body, ask) || !strings.Contains(inApp.notices[0].body, emails.When(due)) {
				t.Fatalf("notices = %+v, want one to %s with the request and deadline", inApp.notices, tc.name)
			}
		})
	}
}

func TestBuyerIsToldWhenADisputeOpensAndWhenTimeIsRunningOut(t *testing.T) {
	due := time.Date(2026, 12, 11, 15, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	started := func(issue string) services.Event {
		return services.Event{Kind: services.EventDisputeStarted, Order: order, UserID: buyerID, Reason: "Doesn't turn on", Text: issue, ExpiresAt: &due}
	}

	for _, tc := range []struct {
		name string
		ev   services.Event
		mail string
		want string
	}{
		{"opened", started("dead_on_arrival"), "dispute_opened", "Add your photos or video by " + emails.When(due)},
		{"opened, not received", started(services.IssueNotReceived), "dispute_opened", "No photos needed. Press Submit by " + emails.When(due)},
		{"reminder", services.Event{Kind: services.EventDisputeEvidenceDue, Order: order, UserID: buyerID, Reason: "Doesn't turn on", ExpiresAt: &due}, "dispute_evidence_due", "or the dispute closes and the seller is paid"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(tc.ev)
			n.Wait()
			if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["ada@example.com"], ",") != tc.mail {
				t.Fatalf("emails = %v, want %s to the buyer only", got, tc.mail)
			}
			if len(inApp.notices) != 1 || inApp.notices[0].userID != buyerID || !strings.Contains(inApp.notices[0].body, tc.want) {
				t.Fatalf("notices = %+v, want one to the buyer containing %q", inApp.notices, tc.want)
			}
		})
	}
}
