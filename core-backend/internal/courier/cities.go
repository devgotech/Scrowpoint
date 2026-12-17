package courier

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"unicode"
)

// Terminal checks an address's city against its own list for the state
// (GET /cities?country_code=NG&state_code=<the state's isoCode from
// GET /states>) and answers 400 "Invalid city, please select one from the
// list of cities" otherwise. People type areas ("Lekki Phase 1"), so the
// city sent is Terminal's best match:
//
//  1. the typed city, ignoring case, spaces and punctuation;
//  2. the address's second line (the area) the same way;
//  3. the longest Terminal city named inside either ("Lekki Phase 1" ->
//     "Lekki"), at least four letters long;
//  4. the state's main city: the one named like the state ("Lagos"), or
//     Abuja for the FCT.
//
// If Terminal's list can't be read, or the state has no code, the city goes
// as typed and Terminal decides. A state whose list has none of these fails
// the quote with a value-free reason.

// cityKey reduces a city name to lower-case letters and digits.
func cityKey(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// terminalCities is Terminal's city list for one state, keyed by cityKey.
// A list is read once per state and kept; a failed read isn't kept.
func (t *Terminal) terminalCities(ctx context.Context, state string) (map[string]string, bool) {
	t.mu.Lock()
	code := t.stateCodes[state]
	idx, ok := t.cities[code]
	t.mu.Unlock()
	if code == "" {
		return nil, false
	}
	if ok {
		return idx, true
	}
	var list []struct {
		Name string `json:"name"`
	}
	path := "/cities?country_code=NG&state_code=" + url.QueryEscape(code)
	if err := t.call(ctx, http.MethodGet, path, nil, &list); err != nil || len(list) == 0 {
		return nil, false
	}
	idx = make(map[string]string, len(list))
	for _, c := range list {
		if n := strings.TrimSpace(c.Name); n != "" {
			idx[cityKey(n)] = n
		}
	}
	t.mu.Lock()
	if t.cities == nil {
		t.cities = map[string]map[string]string{}
	}
	t.cities[code] = idx
	t.mu.Unlock()
	return idx, true
}

// terminalCity is Terminal's name for the address's city in state (already
// Terminal's state name). See the rules above.
func (t *Terminal) terminalCity(ctx context.Context, state, city, area string) (string, error) {
	idx, ok := t.terminalCities(ctx, state)
	if !ok {
		return city, nil
	}
	return matchCity(idx, state, city, area)
}

func matchCity(idx map[string]string, state, city, area string) (string, error) {
	typed := []string{cityKey(city), cityKey(area)}
	for _, k := range typed {
		if name, ok := idx[k]; ok && k != "" {
			return name, nil
		}
	}
	bestKey := ""
	for k := range idx {
		if len(k) < 4 || len(k) < len(bestKey) || (len(k) == len(bestKey) && k > bestKey) {
			continue
		}
		for _, in := range typed {
			if strings.Contains(in, k) {
				bestKey = k
				break
			}
		}
	}
	if bestKey != "" {
		return idx[bestKey], nil
	}
	main := []string{stateKey(state)}
	if main[0] == "fct" {
		main = []string{"abuja", "abujafct", "fct"}
	}
	for _, k := range main {
		if name, ok := idx[k]; ok {
			return name, nil
		}
	}
	return "", safeError("Terminal's list of cities has no match for the address's city")
}
