package courier

import (
	"strings"
	"testing"
)

func TestRedactPersonal(t *testing.T) {
	keep := "Delivery Address - Invalid city, please select one from the list of cities"
	cases := []struct{ in, want string }{
		{keep, keep},
		{"Can't reach the pickup point", "Can't reach the pickup point"},
		{"Invalid phone number +234 803 123 4567 for Delivery Address", "Invalid phone number [number] for Delivery Address"},
		{"Invalid phone +234 (803) 123-4567 given", "Invalid phone [number] given"},
		{"phone 08031234567 is invalid", "phone [number] is invalid"},
		{"phone 0803-123-4567 is invalid", "phone [number] is invalid"},
		{"Invalid email ada@example.com for the buyer", "Invalid email [email] for the buyer"},
		{`Invalid city "Lekki Phase 1, 12 Admiralty Way" for state`, "Invalid city [value] for state"},
		{"Invalid line 'Flat 4, Obi street' given", "Invalid line [value] given"},
		{"Postal code 100001 is invalid", "Postal code 100001 is invalid"},
	}
	for _, c := range cases {
		if got := redactPersonal(c.in); got != c.want {
			t.Errorf("redactPersonal(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestDescribeRedactsTerminalMessage(t *testing.T) {
	err := &stepError{Step: "quotes", Err: &apiError{Code: 400, Message: `Invalid phone 08031234567 for "Ada Obi" ada@example.com`}}
	got := Describe(err)
	for _, leak := range []string{"0803", "Ada", "example.com"} {
		if strings.Contains(got, leak) {
			t.Errorf("Describe leaked %q: %s", leak, got)
		}
	}
	if !strings.Contains(got, "step=quotes status=400") {
		t.Errorf("Describe lost the step or status: %s", got)
	}
}
