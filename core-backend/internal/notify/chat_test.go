package notify

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type recordedNotice struct {
	userID      uuid.UUID
	title, body string
	link        string
}

type chatInApp struct {
	mu      sync.Mutex
	notices []recordedNotice
}

func (c *chatInApp) SendNotification(_ context.Context, userID uuid.UUID, _ db.NotificationChannel, _, title, message string, data map[string]interface{}) (*db.Notification, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	link, _ := data["link"].(string)
	c.notices = append(c.notices, recordedNotice{userID, title, message, link})
	return &db.Notification{}, nil
}

func chatEvent(to uuid.UUID, text string) services.Event {
	return services.Event{Kind: services.EventOrderMessage, Order: testOrder(db.EscrowStateInTransit), UserID: to, SenderName: "Ada", Text: text}
}

func TestChatMessageNotifiesTheOtherSide(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	n.Handle(chatEvent(sellerID, "Could you share the tracking number?"))
	n.Wait()

	if len(inApp.notices) != 1 {
		t.Fatalf("in-app notices = %+v", inApp.notices)
	}
	notice := inApp.notices[0]
	if notice.userID != sellerID || notice.title != "New message from Ada" || notice.body != "Could you share the tracking number?" ||
		notice.link != "/escrow/"+testOrder(db.EscrowStateInTransit).ID.String() {
		t.Fatalf("notice = %+v", notice)
	}
	if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["tunde@example.com"], ",") != "order_message" {
		t.Fatalf("emails = %v", got)
	}
	if body := mailer.sent[0].Body; !strings.Contains(body, "Could you share the tracking number?") || !strings.Contains(body, "/escrow/") {
		t.Fatalf("email body:\n%s", body)
	}
}

func TestChatEmailsAreSentAtMostEvery30Minutes(t *testing.T) {
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	n.now = func() time.Time { return now }

	for _, step := range []time.Duration{0, 5 * time.Minute, 20 * time.Minute} {
		now = now.Add(step)
		n.Handle(chatEvent(sellerID, "hello"))
		n.Wait()
	}
	if len(mailer.sent) != 1 || len(inApp.notices) != 3 {
		t.Fatalf("emails = %d, notices = %d; want 1 email and a notice for each message", len(mailer.sent), len(inApp.notices))
	}
	// The other person has their own allowance.
	n.Handle(chatEvent(buyerID, "shipped"))
	n.Wait()
	// And 30 minutes after the last email, the seller gets another.
	now = now.Add(6 * time.Minute)
	n.Handle(chatEvent(sellerID, "still there?"))
	n.Wait()
	if got := mailer.byRecipient(); len(got["ada@example.com"]) != 1 || len(got["tunde@example.com"]) != 2 {
		t.Fatalf("emails = %v", got)
	}
}
