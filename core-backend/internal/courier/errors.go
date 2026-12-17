package courier

import (
	"errors"
	"fmt"
	"regexp"
)

var (
	// An email, or any word holding an @.
	logEmailRe = regexp.MustCompile(`\S*@\S*`)
	// A phone-like number: 7 or more digits, with optional + and spaces,
	// dashes, dots or brackets between them.
	logPhoneRe = regexp.MustCompile(`\+?\d(?:[\s().\-/]{0,2}\d){6,}`)
	// A quoted value: "..." or '...' (a plain apostrophe inside a word, as in
	// "can't", is not a quote: it needs a non-letter before it).
	logQuotedRe = regexp.MustCompile(`"[^"]*"|(?:^|[^\pL])'[^']*'`)
)

// redactPersonal hides anything in a provider message that may be a buyer's
// or seller's personal data echoed back: emails, phone numbers and quoted
// values. The rest of the text, such as "Delivery Address - Invalid city,
// please select one from the list of cities", is kept.
func redactPersonal(s string) string {
	s = logEmailRe.ReplaceAllString(s, "[email]")
	s = logPhoneRe.ReplaceAllString(s, "[number]")
	s = logQuotedRe.ReplaceAllStringFunc(s, func(m string) string {
		if m[0] == '"' {
			return "[value]"
		}
		return m[:1] + "[value]" // keep the character before the quote
	})
	return s
}

// safeError is an error whose text is a constant written in this package
// (no request values), so it may be logged as it is.
type safeError string

func (e safeError) Error() string { return string(e) }

// stepError says which Terminal call failed. It wraps the cause, so
// errors.Is (ErrNoRates, ErrUncertain) and errors.As (apiError) still work.
type stepError struct {
	Step string
	Err  error
}

func (e *stepError) Error() string { return e.Step + ": " + e.Err.Error() }
func (e *stepError) Unwrap() error { return e.Err }

// Describe is the log line for a failed provider call: the step, Terminal's
// HTTP status and Terminal's own message. It never includes request values:
// only constants, the status code, and Terminal's answer text (printable
// characters only, shortened, quoted so it stays on one line).
func Describe(err error) string {
	if err == nil {
		return "step=unknown"
	}
	step, inner := "unknown", err
	var se *stepError
	if errors.As(err, &se) {
		step, inner = se.Step, se.Err
	}
	var ae *apiError
	if errors.As(err, &ae) {
		return fmt.Sprintf("step=%s status=%d message=%q", step, ae.Code, shortText(redactPersonal(ae.Message)))
	}
	var safe safeError
	if errors.As(err, &safe) {
		return fmt.Sprintf("step=%s reason=%q", step, string(safe))
	}
	if errors.Is(err, ErrUncertain) {
		// "(timed out)", "(Terminal answered 502)": constants and a status.
		return fmt.Sprintf("step=%s reason=%q", step, shortText(redactPersonal(inner.Error())))
	}
	return fmt.Sprintf("step=%s reason=%q", step, "other error")
}
