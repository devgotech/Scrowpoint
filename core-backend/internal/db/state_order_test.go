package db

import (
	"reflect"
	"testing"
)

// Saves must touch rows in the same order every time, so two instances saving
// at once wait for each other instead of deadlocking.
func TestSortedStateNamesIsStable(t *testing.T) {
	states := map[string][]byte{"orders": nil, "auth": nil, "waitlist": nil, "email_log": nil, "kyc": nil}
	want := []string{"auth", "email_log", "kyc", "orders", "waitlist"}
	for i := 0; i < 20; i++ {
		if got := sortedStateNames(states); !reflect.DeepEqual(got, want) {
			t.Fatalf("sortedStateNames = %v, want %v", got, want)
		}
	}
}
