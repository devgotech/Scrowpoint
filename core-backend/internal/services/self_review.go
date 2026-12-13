package services

import "errors"

// ErrSelfReview is matched (with errors.Is) by every refusal of a staff
// member deciding on their own item: their own identity check, payout, case,
// credit and so on. Handlers answer these with 403.
var ErrSelfReview = errors.New("staff can't decide on their own items")

// selfReviewError carries the plain message shown to the staff member.
type selfReviewError struct{ message string }

func (e *selfReviewError) Error() string        { return e.message }
func (e *selfReviewError) Is(target error) bool { return target == ErrSelfReview }

func newSelfReviewError(message string) error { return &selfReviewError{message: message} }

// Plain refusals, one per kind of item.
var (
	ErrOwnIdentityCheck = newSelfReviewError("You can't review your own identity check. Ask another admin.")
	ErrOwnPayoutAccount = newSelfReviewError("You can't review your own payout account. Ask another admin.")
	ErrOwnBusiness      = newSelfReviewError("You can't review your own business verification. Ask another admin.")
	ErrOwnRecovery      = newSelfReviewError("You can't review your own account recovery. Ask another admin.")
	ErrOwnMoney         = newSelfReviewError("You can't retry a payout or refund to your own account. Ask another admin.")
	ErrOwnReturnCost    = newSelfReviewError("You can't decide a return cost on your own order. Ask another admin.")
	ErrOwnCredit        = newSelfReviewError("You can't change credit on your own account. Ask another admin.")
	ErrOwnReport        = newSelfReviewError("You can't decide a report you made or that is about you. Ask another admin.")
	ErrOwnDispute       = newSelfReviewError("You can't act on a dispute on your own order. Ask another admin.")
	ErrOwnTicket        = newSelfReviewError("You can't handle your own support ticket. Ask another team member.")
	ErrOwnReverify      = newSelfReviewError("You can't ask for your own identity check again. Ask another admin.")
)
