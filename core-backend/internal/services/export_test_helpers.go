package services

import "time"

// TOTPCodeForTest returns the authenticator code for secret at time at. It
// exists for tests in other packages; production code never needs it.
func TOTPCodeForTest(secret string, at time.Time) string {
	code, _ := totpCode(secret, at.Unix()/totpPeriod)
	return code
}
