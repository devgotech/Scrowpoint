package services

import (
	"encoding/json"
	"testing"
)

func TestBouncesAndComplaintsStopEmails(t *testing.T) {
	l := NewEmailLog()
	order := EmailMessage{Category: EmailOrders, Template: "order_shipped", To: "Ada@Example.com"}
	reset := EmailMessage{Category: EmailSecurity, Template: "password_reset", To: "ada@example.com"}

	// A temporary bounce (full mailbox) is counted but stops nothing.
	l.RecordDelivery(DeliveryEvent{Result: EmailResultBounced, To: "ada@example.com", Category: EmailOrders, Template: "order_shipped"})
	if blocked, _ := l.Blocked(order); blocked {
		t.Fatal("a temporary bounce blocked the address")
	}

	// A complaint stops everything but security emails.
	l.RecordDelivery(DeliveryEvent{Result: EmailResultComplained, To: "ada@example.com", Category: EmailOrders, Template: "order_shipped", Permanent: true})
	if blocked, why := l.Blocked(order); !blocked || why == "" {
		t.Fatal("a complaint didn't block order emails")
	}
	if blocked, _ := l.Blocked(reset); blocked {
		t.Fatal("a complaint blocked a password reset")
	}

	// A hard bounce stops every email, and outranks the complaint.
	l.RecordDelivery(DeliveryEvent{Result: EmailResultBounced, To: "ADA@example.com", Permanent: true, Detail: "Permanent General"})
	if blocked, _ := l.Blocked(reset); !blocked {
		t.Fatal("a hard bounce didn't block a password reset")
	}
	l.RecordDelivery(DeliveryEvent{Result: EmailResultComplained, To: "ada@example.com", Permanent: true})
	if s := l.Suppressions(); len(s) != 1 || s[0].Reason != EmailResultBounced {
		t.Fatalf("suppressions = %+v", s)
	}

	stats := l.Stats(7)
	if stats.Totals[EmailResultBounced] != 2 || stats.Totals[EmailResultComplained] != 2 || len(stats.Suppressed) != 1 {
		t.Fatalf("stats = %+v", stats.Totals)
	}
	if stats.ByTemplate["unknown"][EmailResultBounced] != 1 {
		t.Fatalf("an untagged bounce wasn't counted as unknown: %+v", stats.ByTemplate)
	}

	// Saved and restored with the rest of the log.
	raw, _ := json.Marshal(l.exportState())
	var state emailLogState
	_ = json.Unmarshal(raw, &state)
	restored := NewEmailLog()
	restored.restoreState(state)
	if blocked, _ := restored.Blocked(order); !blocked {
		t.Fatal("the block was lost on restart")
	}

	if !restored.Unsuppress(" Ada@example.com ") {
		t.Fatal("unblocking failed")
	}
	if blocked, _ := restored.Blocked(reset); blocked {
		t.Fatal("still blocked after unblocking")
	}
	if restored.Unsuppress("ada@example.com") {
		t.Fatal("unblocked an address that wasn't blocked")
	}
}

func TestResendTagsNameTheEmail(t *testing.T) {
	tags := resendTags(EmailMessage{Category: EmailDisputes, Template: "dispute verdict!"})
	if len(tags) != 2 || tags[0] != (resendTag{"category", "disputes"}) || tags[1] != (resendTag{"template", "disputeverdict"}) {
		t.Fatalf("tags = %+v", tags)
	}
}
