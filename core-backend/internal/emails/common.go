package emails

import (
	"strings"
	"time"
)

// wat is West Africa Time, where Scrowpoint's users are. Nigeria has no
// daylight saving, so a fixed zone is exact and needs no tz database.
var wat = time.FixedZone("WAT", 60*60)

// When formats a time for an email, e.g. "Sat 5 Dec 2026, 19:05 WAT".
func When(t time.Time) string {
	return t.In(wat).Format("Mon 2 Jan 2006, 15:04 MST")
}

// greet is the opening line: "Hi Ada," from a full name, or "Hi there,".
func greet(name string) string {
	if fields := strings.Fields(name); len(fields) > 0 {
		return "Hi " + fields[0] + ","
	}
	return "Hi there,"
}

// Order identifies the order an email is about. ID goes in links (the order's
// UUID); Ref is what the reader sees, e.g. "#3F2A9C1B", and defaults to ID.
// Amount is already formatted for display (e.g. "₦250,000"), so callers keep
// control of money formatting.
type Order struct {
	ID     string
	Ref    string
	Item   string // e.g. "iPhone 14 Pro, 256 GB"
	Amount string
}

func (o Order) ref() string {
	if o.Ref != "" {
		return o.Ref
	}
	return o.ID
}

func (o Order) details() []Detail {
	rows := []Detail{{Label: "Order", Value: o.ref()}}
	if o.Item != "" {
		rows = append(rows, Detail{Label: "Item", Value: o.Item})
	}
	if o.Amount != "" {
		rows = append(rows, Detail{Label: "Amount", Value: o.Amount})
	}
	return rows
}

func (o Order) room(links Links) *Action {
	return &Action{Label: "Open the escrow room", URL: links.URL("/escrow/" + o.ID)}
}

// itemOr names the item, or "your order" when it isn't known.
func (o Order) itemOr(fallback string) string {
	if o.Item != "" {
		return o.Item
	}
	return fallback
}
