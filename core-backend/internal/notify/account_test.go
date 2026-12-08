package notify

import (
	"reflect"
	"testing"

	"core-backend/internal/services"
)

func TestAccountSuspensionEmailsTheUser(t *testing.T) {
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventAccountSuspended, UserID: sellerID, Reason: "Fake listing photos"},
			map[string][]string{"tunde@example.com": {"account_suspended"}}},
		{services.Event{Kind: services.EventAccountReinstated, UserID: sellerID, Reason: "Photos checked"},
			map[string][]string{"tunde@example.com": {"account_reinstated"}}},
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
