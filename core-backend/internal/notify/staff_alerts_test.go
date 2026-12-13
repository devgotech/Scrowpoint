package notify

import (
	"context"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

var staffID = uuid.MustParse("33333333-3333-3333-3333-333333333333")

func lookupWithStaff(ctx context.Context, id uuid.UUID) (*db.User, error) {
	if id == staffID {
		return &db.User{ID: id, Name: "Kemi Ade", Email: "kemi@example.com", Role: db.RoleSeniorMediator}, nil
	}
	return lookup(ctx, id)
}

func TestUnassignedCaseAlertGoesToTheStaffMember(t *testing.T) {
	since := time.Now().Add(-5 * time.Hour)
	ev := services.Event{Kind: services.EventDisputeUnassigned, Order: testOrder(db.EscrowStateDisputed), UserID: staffID,
		DisputeID: uuid.New(), Reason: "needs_senior", Since: &since}
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookupWithStaff, "https://www.scrowpoint.test")
	n.Handle(ev)
	n.Wait()
	if got, want := mailer.byRecipient(), map[string][]string{"kemi@example.com": {"internal_dispute_unassigned"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("emails = %v, want %v", got, want)
	}
	notices := inAppNotices(ev)
	if len(notices) != 1 || notices[0].to != staffID || notices[0].link != "/admin/disputes" ||
		!strings.Contains(notices[0].message, "5 hours") || !strings.Contains(notices[0].message, "senior") {
		t.Fatalf("notices = %+v", notices)
	}
	// Never to the buyer or seller, even if asked.
	ev.UserID = buyerID
	if notices := inAppNotices(ev); len(notices) != 0 {
		t.Fatalf("the buyer got a staff alert: %+v", notices)
	}
}

func TestStaffRoleChangeEmailsThePerson(t *testing.T) {
	ev := services.Event{Kind: services.EventStaffRoleChanged, UserID: staffID, Item: "senior_mediator", Reason: "mediator", Amount: 500000}
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookupWithStaff, "https://www.scrowpoint.test")
	n.Handle(ev)
	n.Wait()
	if got, want := mailer.byRecipient(), map[string][]string{"kemi@example.com": {"staff_role_changed"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("emails = %v, want %v", got, want)
	}
	if notices := inAppNotices(ev); len(notices) != 1 || notices[0].title != "Your role is now mediator" {
		t.Fatalf("notices = %+v", notices)
	}
}
