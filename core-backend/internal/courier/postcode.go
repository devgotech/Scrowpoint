package courier

import "strings"

// Terminal refuses an address without line2, email and zip ("Missing pickup
// required fields: line2, email, zip"), so every address we send has all
// three, never empty.

// DefaultContactEmail is the last fallback for the courier contact address.
const DefaultContactEmail = "support@scrowpoint.com"

// GenericPostcode is sent when the customer gave no postcode and we have no
// verified code for their state: Lagos Ikeja GPO. It only satisfies
// Terminal's "zip is required" rule; the street, city and state carry the
// real location.
const GenericPostcode = "100001"

// ContactEmailFromEnv picks the email sent to the courier on every address:
// COURIER_CONTACT_EMAIL, else SUPPORT_INBOX_EMAIL, else support@scrowpoint.com.
// Never a user's own email.
func ContactEmailFromEnv(get func(string) string) string {
	for _, key := range []string{"COURIER_CONTACT_EMAIL", "SUPPORT_INBOX_EMAIL"} {
		if v := strings.TrimSpace(get(key)); v != "" {
			return v
		}
	}
	return DefaultContactEmail
}

// statePostcodes holds only codes confirmed in the NIPOST post office list
// as quoted on https://en.wikipedia.org/wiki/Postal_codes_in_Nigeria (which
// cites NIPOST's "Post Offices" page): Lagos (Ikeja), FCT (Garki), Rivers
// (Port Harcourt), Enugu and Imo. Other sites disagree with each other for
// many states (Kano and Kaduna are swapped, Kogi is 260001 or 270001), so
// those states use GenericPostcode until someone checks them against
// NIPOST's own list (postcode.gov.ng). Keys are normalised state names.
var statePostcodes = map[string]string{
	"lagos":  "100001",
	"fct":    "900001",
	"rivers": "500001",
	"enugu":  "400001",
	"imo":    "460001",
}

func normState(s string) string {
	v := strings.ToLower(strings.TrimSpace(s))
	v = strings.TrimSpace(strings.TrimSuffix(v, " state"))
	switch v {
	case "abuja", "federal capital territory", "fct abuja", "abuja fct", "fct, abuja":
		return "fct"
	}
	return v
}

// PostcodeFor is the customer's postcode if given, else the state's main
// postcode, else GenericPostcode. Never empty.
func PostcodeFor(postcode, state string) string {
	if p := strings.TrimSpace(postcode); p != "" {
		return p
	}
	if p, ok := statePostcodes[normState(state)]; ok {
		return p
	}
	return GenericPostcode
}
