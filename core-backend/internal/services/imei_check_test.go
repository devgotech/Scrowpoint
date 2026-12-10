package services

import (
	"context"
	"strings"
	"testing"
)

// The IMEI check reports only what it really checks: the check digit and
// duplicates. It never claims a device is clean, stolen or locked.
func TestVerifyIMEIClaimsOnlyWhatItChecks(t *testing.T) {
	listings := NewListingService(NewAuthService())
	ctx := context.Background()

	cases := []struct {
		imei  string
		valid bool
	}{
		{"358941092837460", true},  // check digit right
		{"358941092837461", false}, // one digit off: no longer let through for starting with 35
		{"000000000000000", true},  // passes the check digit; no made-up "blacklisted" result
		{"ABC123456789", true},     // serial number: no check digit to test
		{"7HKQ2R3", true},          // Dell Service Tag: 7 characters
		{"PF2XK4QL", true},         // Lenovo serial: 8 characters
		{"C02HK4R7Q6L4", true},     // Apple serial: 12 characters
		{"AB12", false},            // too short to be a serial
		{"ABC-123_456?", false},    // not letters and digits
	}
	for _, c := range cases {
		res, err := listings.VerifyIMEI(ctx, IMEIVerificationInput{IMEI: c.imei})
		if err != nil {
			t.Fatalf("VerifyIMEI(%q): %v", c.imei, err)
		}
		if res.Valid != c.valid {
			t.Errorf("VerifyIMEI(%q).Valid = %v, want %v (%s)", c.imei, res.Valid, c.valid, res.Message)
		}
		if res.BlacklistStatus != DeviceCheckNotChecked || res.ICloudLockStatus != DeviceCheckNotChecked {
			t.Errorf("VerifyIMEI(%q) claims blacklist %q, iCloud %q", c.imei, res.BlacklistStatus, res.ICloudLockStatus)
		}
		for _, claim := range []string{"GSMA", "NCC", "Registry", "Clear"} {
			if strings.Contains(res.Message, claim) || strings.Contains(res.VerificationRef, claim) {
				t.Errorf("VerifyIMEI(%q) message %q / ref %q claims %q", c.imei, res.Message, res.VerificationRef, claim)
			}
		}
	}
}
