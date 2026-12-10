package services

import (
	"fmt"
	"regexp"
	"strings"

	"core-backend/internal/db"
)

// Listing details (E6, context_docs/18_listing_details.md): where the gadget
// is from, its faults, repairs, what comes in the box, the warranty left, and
// a per-category set of answers ("specs"). The tables below say which answers
// each category takes and which are required to publish.
//
// KEEP IN STEP WITH frontend-web/lib/listingSpecs.ts: the two tables must list
// the same keys, values and required flags, so the form and the API agree.
//
// Categories are the ids the sell form uses: smartphone, laptop, tablet,
// wearable (watch) and gaming (console). Storage, battery percentage, IMEI or
// serial, colour and condition already have their own listing fields, so they
// are not repeated here.

// ListingNotSure is the answer for something the seller honestly can't tell.
// It counts as an answer when checking required details.
const ListingNotSure = "not_sure"

// enforceListingDetails turns on the required-details check at publish. It is
// off in piece 1 of E6 because the sell form does not collect these answers
// yet; piece 2 (the per-category forms) switches it on.
const enforceListingDetails = false

// Limits that keep a listing from growing without bound.
const (
	maxSpecKeys     = 20
	maxSpecTextLen  = 60
	maxListItems    = 12
	maxSpecDigitLen = 6
)

// ListingOrigins are the answers to "where is it from".
var ListingOrigins = []string{"new_sealed", "open_box", "foreign_used", "nigerian_used"}

// ListingFaultOptions: "none" means no faults and can't be combined.
var ListingFaultOptions = []string{
	"none", "screen_cracked", "screen_marks_or_dead_pixels", "back_glass_cracked", "body_dents",
	"battery_drains_fast", "camera_issue", "speaker_or_mic_issue", "charging_port_issue",
	"buttons_issue", "wifi_or_bluetooth_issue", "sim_or_signal_issue", "face_or_touch_id_issue",
	"keyboard_issue", "hinge_issue", "overheating", "other",
}

// ListingRepairOptions: "none" means never repaired and can't be combined.
var ListingRepairOptions = []string{"none", "screen", "battery", "back_glass", "other"}

// ListingBoxOptions are the things that can come with the gadget.
var ListingBoxOptions = []string{"box", "charger", "cable", "receipt", "case", "other"}

type specKind int

const (
	specEnum   specKind = iota // one of Values
	specNumber                 // digits, optionally one decimal point, within Min..Max
	specText                   // free text up to maxSpecTextLen characters
)

// specDef is one question for a category.
type specDef struct {
	Key      string
	Kind     specKind
	Values   []string // specEnum
	Min, Max float64  // specNumber
	Decimal  bool     // specNumber: allow one decimal place ("13.3")
	NotSure  bool     // "not_sure" is also accepted
	Required bool     // needed to publish (when enforced)
	// AppliesTo, when set, limits Required to listings it returns true for
	// (for example RAM is asked for Android phones only).
	AppliesTo func(l db.Listing) bool
	// Satisfied, when set, also counts the requirement as met (the battery
	// percentage has its own listing field).
	Satisfied func(l db.Listing) bool
	// Label is how the question reads in "missing" messages.
	Label string
}

func enum(key, label string, required bool, notSure bool, values ...string) specDef {
	return specDef{Key: key, Label: label, Kind: specEnum, Values: values, Required: required, NotSure: notSure}
}

func number(key, label string, required bool, notSure bool, min, max float64, decimal bool) specDef {
	return specDef{Key: key, Label: label, Kind: specNumber, Min: min, Max: max, Decimal: decimal, Required: required, NotSure: notSure}
}

func text(key, label string, required bool) specDef {
	return specDef{Key: key, Label: label, Kind: specText, Required: required}
}

func isApple(l db.Listing) bool {
	return strings.EqualFold(strings.TrimSpace(l.Brand), "apple")
}

func notApple(l db.Listing) bool { return !isApple(l) }

// batteryHealthSpec: the percentage is the listing's own batteryHealth field;
// a seller whose gadget shows no figure answers "not_sure" here instead.
func batteryHealthSpec() specDef {
	return specDef{
		Key: "batteryHealth", Label: "battery health", Kind: specEnum, Values: []string{ListingNotSure},
		Required:  true,
		Satisfied: func(l db.Listing) bool { return l.BatteryHealth > 0 },
	}
}

var (
	yesNo       = []string{"yes", "no"}
	screenState = []string{"no_marks", "light_scratches", "cracked", "replaced"}
)

// listingSpecTables is the per-category table of answers.
var listingSpecTables = map[string][]specDef{
	"smartphone": {
		{Key: "ram", Label: "RAM", Kind: specNumber, Min: 1, Max: 64, NotSure: true, Required: true, AppliesTo: notApple},
		enum("screen", "screen", true, false, screenState...),
		enum("biometrics", "Face ID, Touch ID or fingerprint", true, false, "works", "not_working", "not_on_this_phone"),
		enum("accountLock", "iCloud or Google account lock", true, false, "signed_out", "locked"),
		enum("network", "network lock", true, true, "unlocked", "locked"),
		text("networkLockedTo", "network it is locked to", false),
		enum("sim", "SIM", false, false, "single", "dual", "esim"),
		{Key: "partsMessage", Label: "iPhone parts message", Kind: specEnum, NotSure: true, Required: true, AppliesTo: isApple,
			Values: []string{"none", "screen", "battery", "camera", "several"}},
		batteryHealthSpec(),
	},
	"laptop": {
		text("processor", "processor", true),
		number("ram", "RAM", true, false, 2, 128, false),
		enum("storageType", "storage type", true, true, "ssd", "hdd", "ssd_and_hdd"),
		number("screenSizeInches", "screen size", true, false, 7, 25, true),
		text("graphics", "graphics", false),
		number("batteryCycles", "battery cycle count", true, true, 0, 5000, false),
		number("batteryHours", "battery hours", false, true, 0, 30, true),
		enum("keyboard", "keyboard", true, false, "all_keys_work", "some_keys_faulty"),
		enum("keyboardLayout", "keyboard layout", false, true, "us", "uk", "other"),
		enum("chargerIncluded", "charger included", true, false, yesNo...),
		enum("os", "operating system", true, false, "macos", "windows", "linux", "chromeos", "none"),
		enum("accountLock", "Apple ID or activation lock", true, false, "signed_out", "not_applicable", "locked"),
		number("year", "year", false, true, 1990, 2035, false),
	},
	"tablet": {
		{Key: "ram", Label: "RAM", Kind: specNumber, Min: 1, Max: 64, NotSure: true, Required: true, AppliesTo: notApple},
		enum("screen", "screen", true, false, screenState...),
		enum("biometrics", "Face ID, Touch ID or fingerprint", true, false, "works", "not_working", "not_on_this_tablet"),
		enum("accountLock", "iCloud or Google account lock", true, false, "signed_out", "locked"),
		enum("connectivity", "Wi-Fi or cellular", true, false, "wifi_only", "wifi_and_cellular"),
		enum("network", "network lock", false, true, "unlocked", "locked"),
		text("networkLockedTo", "network it is locked to", false),
		enum("pencilIncluded", "pencil included", false, false, yesNo...),
		enum("keyboardIncluded", "keyboard included", false, false, yesNo...),
		batteryHealthSpec(),
	},
	"wearable": {
		number("sizeMm", "case size in mm", true, false, 20, 60, false),
		enum("connectivity", "GPS or cellular", true, false, "gps", "gps_and_cellular"),
		enum("bandIncluded", "band included", true, false, yesNo...),
		enum("accountLock", "paired to the owner's phone (activation lock)", true, false, "signed_out", "locked"),
		enum("screen", "screen", false, false, screenState...),
		batteryHealthSpec(),
	},
	"gaming": {
		text("edition", "model and edition", true),
		number("controllers", "controllers included", true, false, 0, 8, false),
		enum("accountLock", "account removed", true, false, "signed_out", "locked"),
		enum("onlineBan", "banned from playing online", true, true, "no", "yes"),
		enum("cables", "cables included", true, false, "all", "some", "none"),
	},
}

// ListingSpecKeys returns the keys a category takes, in table order.
func ListingSpecKeys(category string) []string {
	var keys []string
	for _, d := range listingSpecTables[category] {
		keys = append(keys, d.Key)
	}
	return keys
}

func specDefFor(category, key string) (specDef, bool) {
	for _, d := range listingSpecTables[category] {
		if d.Key == key {
			return d, true
		}
	}
	return specDef{}, false
}

var numberPattern = regexp.MustCompile(`^\d{1,` + fmt.Sprint(maxSpecDigitLen) + `}(\.\d)?$`)

func containsString(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// checkValue validates one answer (already trimmed and non-empty).
func (d specDef) checkValue(v string) error {
	invalid := fmt.Errorf("%q isn't a valid answer for %s", v, d.Label)
	if d.NotSure && v == ListingNotSure {
		return nil
	}
	switch d.Kind {
	case specEnum:
		if !containsString(d.Values, v) {
			return invalid
		}
	case specNumber:
		if !numberPattern.MatchString(v) || (!d.Decimal && strings.Contains(v, ".")) {
			return invalid
		}
		var f float64
		if _, err := fmt.Sscanf(v, "%g", &f); err != nil || f < d.Min || f > d.Max {
			return invalid
		}
	case specText:
		if len([]rune(v)) > maxSpecTextLen {
			return fmt.Errorf("the answer for %s must be %d characters or fewer", d.Label, maxSpecTextLen)
		}
		if strings.ContainsAny(v, "\r\n\t<>") {
			return invalid
		}
	}
	return nil
}

// cleanSpecs trims the answers, drops empty ones (an unanswered question) and
// checks the rest against the category's table.
func cleanSpecs(category string, in map[string]string) (map[string]string, error) {
	out := map[string]string{}
	for key, raw := range in {
		v := strings.TrimSpace(raw)
		if v == "" {
			continue
		}
		def, ok := specDefFor(category, key)
		if !ok {
			if len(listingSpecTables[category]) == 0 {
				return nil, fmt.Errorf("this kind of gadget doesn't take extra details, so %q can't be saved", key)
			}
			return nil, fmt.Errorf("%q isn't a question for this kind of gadget", key)
		}
		if err := def.checkValue(v); err != nil {
			return nil, err
		}
		out[key] = v
	}
	if len(out) > maxSpecKeys {
		return nil, fmt.Errorf("too many details; at most %d", maxSpecKeys)
	}
	return out, nil
}

// cleanChoiceList trims, dedupes and checks a list against its allowed
// values. "none" can't sit beside other choices.
func cleanChoiceList(label string, in []string, allowed []string) ([]string, error) {
	out := []string{}
	seen := map[string]bool{}
	for _, raw := range in {
		v := strings.TrimSpace(raw)
		if v == "" || seen[v] {
			continue
		}
		if !containsString(allowed, v) {
			return nil, fmt.Errorf("%q isn't a valid answer for %s", v, label)
		}
		seen[v] = true
		out = append(out, v)
	}
	if len(out) > maxListItems {
		return nil, fmt.Errorf("too many choices for %s; at most %d", label, maxListItems)
	}
	if seen["none"] && len(out) > 1 {
		return nil, fmt.Errorf(`"none" can't be combined with other choices for %s`, label)
	}
	return out, nil
}

var warrantyPattern = regexp.MustCompile(`^(20\d\d)-(0[1-9]|1[0-2])$`)

// listingDetails is a validated change to a listing's details. A nil field
// leaves the listing's value alone.
type listingDetails struct {
	origin        *string
	faults        *[]string
	repairs       *[]string
	inTheBox      *[]string
	warrantyUntil *string
	specs         *map[string]string
}

// resolveListingDetails checks the details in `in` against the category the
// listing will have (the category is only used to pick the table), and
// returns the change to apply. Nothing is changed when it errors.
func resolveListingDetails(category string, in DraftListingInput) (listingDetails, error) {
	var d listingDetails
	if v := strings.TrimSpace(in.Origin); v != "" {
		if !containsString(ListingOrigins, v) {
			return d, fmt.Errorf("%q isn't a valid answer for where the gadget is from", v)
		}
		d.origin = &v
	}
	if in.Faults != nil {
		l, err := cleanChoiceList("faults", in.Faults, ListingFaultOptions)
		if err != nil {
			return d, err
		}
		d.faults = &l
	}
	if in.Repairs != nil {
		l, err := cleanChoiceList("repairs", in.Repairs, ListingRepairOptions)
		if err != nil {
			return d, err
		}
		d.repairs = &l
	}
	if in.InTheBox != nil {
		l, err := cleanChoiceList("what's in the box", in.InTheBox, ListingBoxOptions)
		if err != nil {
			return d, err
		}
		d.inTheBox = &l
	}
	if in.WarrantyUntil != nil {
		v := strings.TrimSpace(*in.WarrantyUntil)
		if v != "" && !warrantyPattern.MatchString(v) {
			return d, fmt.Errorf("%q isn't a valid answer for when the warranty ends; use a month like 2027-03", v)
		}
		d.warrantyUntil = &v
	}
	if in.Specs != nil {
		m, err := cleanSpecs(category, in.Specs)
		if err != nil {
			return d, err
		}
		d.specs = &m
	}
	return d, nil
}

// apply writes the change onto l, for a listing now in `category`. It
// replaces slices and maps rather than editing them, because a listing copy
// shares them with the stored one. Specs that don't belong to the category
// are dropped, so changing category never leaves stale answers behind.
func (d listingDetails) apply(l *db.Listing, category string) {
	if d.origin != nil {
		l.Origin = *d.origin
	}
	if d.faults != nil {
		l.Faults = *d.faults
	}
	if d.repairs != nil {
		l.Repairs = *d.repairs
	}
	if d.inTheBox != nil {
		l.InTheBox = *d.inTheBox
	}
	if d.warrantyUntil != nil {
		l.WarrantyUntil = *d.warrantyUntil
	}
	source := l.Specs
	if d.specs != nil {
		source = *d.specs
	}
	kept := map[string]string{}
	for k, v := range source {
		if _, ok := specDefFor(category, k); ok {
			kept[k] = v
		}
	}
	if len(kept) == 0 {
		kept = nil
	}
	l.Specs = kept
}

// missingListingDetails lists, in plain words, the required details a listing
// still lacks. "Not sure" counts as an answer where the table allows it. A
// listing in a category with no table needs only the shared details.
func missingListingDetails(l db.Listing) []string {
	var missing []string
	if l.Origin == "" {
		missing = append(missing, "where the gadget is from")
	}
	if len(l.Faults) == 0 {
		missing = append(missing, "faults (or \"none\")")
	}
	if len(l.Repairs) == 0 {
		missing = append(missing, "repairs (or \"none\")")
	}
	for _, def := range listingSpecTables[l.Category] {
		if !def.Required || (def.AppliesTo != nil && !def.AppliesTo(l)) {
			continue
		}
		if l.Specs[def.Key] != "" || (def.Satisfied != nil && def.Satisfied(l)) {
			continue
		}
		missing = append(missing, def.Label)
	}
	return missing
}

// checkListingDetailsForPublish is what publishing needs of the details: an
// account lock must be off (always checked), and, once enforceListingDetails
// is on, every required detail answered.
func checkListingDetailsForPublish(l db.Listing) error {
	if l.Specs["accountLock"] == "locked" {
		return fmt.Errorf("sign the gadget out of its account (iCloud, Google, Apple ID or console account) before publishing; a locked gadget can't be sold on Scrowpoint")
	}
	// PIECE 2 OF E6 turns this on, once the sell form collects the details.
	if enforceListingDetails {
		if missing := missingListingDetails(l); len(missing) > 0 {
			return fmt.Errorf("answer these before publishing: %s", strings.Join(missing, ", "))
		}
	}
	return nil
}
