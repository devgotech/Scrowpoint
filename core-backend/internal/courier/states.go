package courier

import (
	"context"
	"net/http"
	"strings"
	"unicode"
)

// Terminal validates the state of every address against its own list
// (GET /states?country_code=NG) and answers 400 "Invalid state, please select
// a state from the list of states" otherwise. Our forms store "FCT" and
// "Lagos"; Terminal's list is the country-state-city dataset, where Abuja is
// "Abuja Federal Capital Territory". The docs (docs.terminal.africa, Get
// States) show only the response shape, not the Nigerian names, so at first
// use we read the real list and match our name against it; staticStates is
// the fallback when that read fails.
//
// Cities are checked too (400 "Invalid city, please select one from the list
// of cities"); see cities.go.

// staticStates is the Nigerian list as the country-state-city dataset names
// it, used only when Terminal's own list can't be read.
var staticStates = []string{
	"Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River",
	"Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano",
	"Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo",
	"Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara", "Abuja Federal Capital Territory",
}

// stateKey reduces a state name to letters only, lower case, without a
// trailing "state", and folds the known aliases together.
func stateKey(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) {
			b.WriteRune(r)
		}
	}
	k := strings.TrimSuffix(b.String(), "state")
	if k == "" {
		k = b.String()
	}
	switch k {
	case "fct", "abuja", "federalcapitalterritory", "fctabuja", "abujafct", "abujafederalcapitalterritory":
		return "fct"
	case "nassarawa":
		return "nasarawa"
	}
	if strings.Contains(k, "federalcapital") {
		return "fct"
	}
	return k
}

func indexStates(names []string) map[string]string {
	m := make(map[string]string, len(names))
	for _, n := range names {
		if n = strings.TrimSpace(n); n != "" {
			m[stateKey(n)] = n
		}
	}
	return m
}

var staticStateIndex = indexStates(staticStates)

// terminalStates is Terminal's list keyed by stateKey. It is read once and
// kept; a failed read isn't kept, so the next quote tries again.
func (t *Terminal) terminalStates(ctx context.Context) (map[string]string, bool) {
	t.mu.Lock()
	idx := t.states
	t.mu.Unlock()
	if idx != nil {
		return idx, true
	}
	var list []struct {
		Name    string `json:"name"`
		IsoCode string `json:"isoCode"`
	}
	if err := t.call(ctx, http.MethodGet, "/states?country_code=NG", nil, &list); err != nil || len(list) == 0 {
		return staticStateIndex, false
	}
	names := make([]string, 0, len(list))
	codes := make(map[string]string, len(list))
	for _, s := range list {
		names = append(names, s.Name)
		if n, c := strings.TrimSpace(s.Name), strings.TrimSpace(s.IsoCode); n != "" && c != "" {
			codes[n] = c
		}
	}
	idx = indexStates(names)
	t.mu.Lock()
	t.states = idx
	t.stateCodes = codes
	t.mu.Unlock()
	return idx, true
}

// terminalState is Terminal's name for one of our state names.
func (t *Terminal) terminalState(ctx context.Context, state string) (string, error) {
	idx, _ := t.terminalStates(ctx)
	if name, ok := idx[stateKey(state)]; ok {
		return name, nil
	}
	return "", safeError("Terminal's list of states has no match for the address's state")
}
