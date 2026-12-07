package notify

import (
	"context"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type fakeInApp struct {
	mu      sync.Mutex
	notices []db.Notification
}

func (f *fakeInApp) SendNotification(_ context.Context, userID uuid.UUID, channel db.NotificationChannel, trigger, title, message string, _ map[string]interface{}) (*db.Notification, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := db.Notification{UserID: userID, Channel: channel, TriggerEvent: trigger, Title: title, Message: message}
	f.notices = append(f.notices, n)
	return &n, nil
}

func TestIdentityEventsEmailAndNotifyTheUser(t *testing.T) {
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventIdentitySubmitted, UserID: sellerID},
			map[string][]string{"tunde@example.com": {"identity_check_started"}}},
		{services.Event{Kind: services.EventIdentityInReview, UserID: sellerID, IdentityRef: "manual_1"},
			map[string][]string{"tunde@example.com": {"identity_needs_review"}, "kyc@scrowpoint.test": {"internal_identity_review"}}},
		{services.Event{Kind: services.EventIdentityApproved, UserID: sellerID, LegalName: "Babatunde Bakare"},
			map[string][]string{"tunde@example.com": {"identity_approved"}}},
		{services.Event{Kind: services.EventIdentityRejected, UserID: sellerID, Reason: "Blurry selfie"},
			map[string][]string{"tunde@example.com": {"identity_rejected"}}},
		{services.Event{Kind: services.EventIdentityReverify, UserID: sellerID, Reason: "Name change"},
			map[string][]string{"tunde@example.com": {"reverification_required"}}},
	}
	for _, tc := range cases {
		t.Run(string(tc.ev.Kind), func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &fakeInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp).WithReviewInbox("kyc@scrowpoint.test")
			n.Handle(tc.ev)
			n.Wait()
			if got := mailer.byRecipient(); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("emails = %v, want %v", got, tc.want)
			}
			if len(inApp.notices) != 1 || inApp.notices[0].UserID != sellerID || inApp.notices[0].Channel != db.NotificationChannelInApp {
				t.Fatalf("in-app notices = %+v, want one for the user", inApp.notices)
			}
			if tc.ev.Reason != "" && !strings.Contains(inApp.notices[0].Message, tc.ev.Reason) {
				t.Errorf("notice %q doesn't give the reason %q", inApp.notices[0].Message, tc.ev.Reason)
			}
		})
	}
}

func TestIdentityEmailsShowTheReasonAndName(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(services.Event{Kind: services.EventIdentityRejected, UserID: sellerID, Reason: "Blurry selfie"})
	n.Handle(services.Event{Kind: services.EventIdentityApproved, UserID: sellerID, LegalName: "Babatunde Bakare"})
	n.Handle(services.Event{Kind: services.EventIdentityApproved, UserID: buyerID})
	n.Wait()
	bodies := map[string]string{}
	for _, msg := range mailer.sent {
		bodies[msg.To+" "+msg.Template] = msg.Body
	}
	if body := bodies["tunde@example.com identity_rejected"]; !strings.Contains(body, "Blurry selfie") {
		t.Errorf("rejection email doesn't give the reason:\n%s", body)
	}
	if body := bodies["tunde@example.com identity_approved"]; !strings.Contains(body, "Babatunde Bakare") {
		t.Errorf("approval email doesn't give the verified name:\n%s", body)
	}
	if body := bodies["ada@example.com identity_approved"]; strings.Contains(body, "Verified legal name") || body == "" {
		t.Errorf("approval with no verified name should leave the name out:\n%s", body)
	}
}

func TestNoReviewAlertWithoutInbox(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "")
	n.Handle(services.Event{Kind: services.EventIdentityInReview, UserID: sellerID})
	n.Wait()
	if got := mailer.byRecipient(); !reflect.DeepEqual(got, map[string][]string{"tunde@example.com": {"identity_needs_review"}}) {
		t.Errorf("emails = %v", got)
	}
}
