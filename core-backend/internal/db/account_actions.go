package db

import (
	"time"

	"github.com/google/uuid"
)

// AccountActionKind is something an admin did to a customer account.
type AccountActionKind string

const (
	AccountSuspended  AccountActionKind = "suspended"
	AccountReinstated AccountActionKind = "reinstated"
)

// AccountAction records an admin suspending or reinstating an account, with
// the reason they gave. An account's actions are kept for good, so the next
// admin can see its history.
type AccountAction struct {
	ID        uuid.UUID         `json:"id"`
	UserID    uuid.UUID         `json:"userId"`
	Kind      AccountActionKind `json:"kind"`
	Reason    string            `json:"reason"`
	AdminID   uuid.UUID         `json:"adminId"`
	AdminName string            `json:"adminName,omitempty"`
	CreatedAt time.Time         `json:"createdAt"`
}
