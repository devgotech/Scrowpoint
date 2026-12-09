package notify

import (
	"reflect"
	"strings"
	"testing"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

func TestReportEmails(t *testing.T) {
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventReportReviewed, UserID: sellerID},
			map[string][]string{"tunde@example.com": {"report_reviewed"}}},
		{services.Event{Kind: services.EventListingTakenDown, UserID: sellerID, Item: "Apple iPhone 13", Reason: "IMEI is on the stolen list"},
			map[string][]string{"tunde@example.com": {"listing_taken_down"}}},
	}
	for _, tc := range cases {
		t.Run(string(tc.ev.Kind), func(t *testing.T) {
			mailer := &fakeMailer{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
			n.Handle(tc.ev)
			n.Wait()
			if got := mailer.byRecipient(); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("emails = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestReportNoticesSayWhatTheyShould(t *testing.T) {
	notices := inAppNotices(services.Event{Kind: services.EventListingTakenDown, UserID: sellerID, Item: "Apple iPhone 13", Reason: "IMEI is on the stolen list"})
	if len(notices) != 1 || notices[0].to != sellerID || !strings.Contains(notices[0].message, "Apple iPhone 13") ||
		!strings.Contains(notices[0].message, "IMEI is on the stolen list") || notices[0].link != "/seller/listings" {
		t.Errorf("take-down notice = %+v", notices)
	}
	notices = inAppNotices(services.Event{Kind: services.EventReportReviewed, UserID: sellerID})
	if len(notices) != 1 || notices[0].to != sellerID {
		t.Errorf("reviewed notice = %+v", notices)
	}

	// The reporter's email never says what happened to the other person.
	_, c := emails.ReportReviewed{UserName: "Ada"}.Build(emails.Links{})
	text := strings.ToLower(strings.Join(c.Paragraphs, " ") + c.Note)
	for _, word := range []string{"suspend", "removed", "taken down"} {
		if strings.Contains(text, word) {
			t.Errorf("reporter email mentions %q", word)
		}
	}
}
