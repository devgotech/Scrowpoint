package services

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

// The admin's courier switch (card: admin switch for courier delivery).
//
// Off means no NEW courier orders: quotes, checkout and the seller's listing
// option are refused, exactly as when no provider is configured. Orders
// already placed keep working: a courier order paid after the switch went off
// was placed before it, so it is still booked; tracking, webhooks, refreshes
// and label cancels after a refund all carry on. The host's provider setting
// stays the master: with none, courier is off whatever the switch says.

// courierSwitch is the saved state: Off, and who changed it last and when.
// At is nil until the switch has been used, which reads as on.
type courierSwitch struct {
	Off    bool       `json:"off"`
	By     uuid.UUID  `json:"by"`
	ByName string     `json:"byName,omitempty"`
	At     *time.Time `json:"at,omitempty"`
}

// ErrCourierNotConfigured: the switch can't help while the host has no
// courier provider and key.
var ErrCourierNotConfigured = errors.New("courier delivery isn't set up on the server, so the switch can't turn it on")

// CourierSwitchView is what staff see of the switch.
type CourierSwitchView struct {
	// Configured is whether the host has a provider and key.
	Configured bool `json:"configured"`
	// SwitchOn is the admin's switch (on until someone turns it off).
	SwitchOn bool `json:"switchOn"`
	// Enabled is whether new orders may use courier: configured and switched on.
	Enabled   bool       `json:"enabled"`
	ChangedBy string     `json:"changedBy,omitempty"`
	ChangedAt *time.Time `json:"changedAt,omitempty"`
}

// SwitchView reports the switch. Safe on nil.
func (c *CourierService) SwitchView() CourierSwitchView {
	if c == nil {
		return CourierSwitchView{SwitchOn: true}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	v := CourierSwitchView{Configured: c.provider != nil, SwitchOn: !c.paused.Off, ChangedBy: c.paused.ByName}
	v.Enabled = v.Configured && v.SwitchOn
	if c.paused.At != nil {
		at := *c.paused.At
		v.ChangedAt = &at
	}
	return v
}

// SetSwitch turns courier delivery on or off for new orders, records who and
// when, and saves it before returning so a restart keeps it. Turning it on
// without a configured provider is refused.
func (c *CourierService) SetSwitch(ctx context.Context, on bool, adminID uuid.UUID, adminName string, now time.Time) (CourierSwitchView, error) {
	if !c.Configured() {
		return c.SwitchView(), ErrCourierNotConfigured
	}
	// One change at a time, so a failed save can't undo another change.
	c.switchMu.Lock()
	defer c.switchMu.Unlock()
	c.mu.Lock()
	prev := c.paused
	c.paused = courierSwitch{Off: !on, By: adminID, ByName: adminName, At: timePtr(now.UTC())}
	c.mu.Unlock()
	if c.checkpoint != nil {
		if err := c.checkpoint(ctx); err != nil {
			// Not saved: put it back rather than say it changed.
			c.mu.Lock()
			c.paused = prev
			c.mu.Unlock()
			return c.SwitchView(), errors.New("couldn't save the switch; try again")
		}
	}
	return c.SwitchView(), nil
}
