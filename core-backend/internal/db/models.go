package db

import (
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
)

type UserRole string

const (
	RoleBuyer    UserRole = "buyer"
	RoleSeller   UserRole = "seller"
	RoleMediator UserRole = "mediator"
	RoleAdmin    UserRole = "admin"
	// RoleSupport answers customer support tickets and works the courier
	// problems queue (until a logistics role exists), and nothing else.
	RoleSupport UserRole = "support"
	// RoleSeniorMediator is a mediator who also takes the cases above a
	// mediator's ruling limit or flagged as risky, approves big rulings, and
	// assigns cases.
	RoleSeniorMediator UserRole = "senior_mediator"
)

// IsMediatorRole reports whether a role works dispute cases as a mediator
// (ordinary or senior).
func IsMediatorRole(role UserRole) bool {
	return role == RoleMediator || role == RoleSeniorMediator
}

// IsStaffRole reports whether a role belongs to Scrowpoint staff (invited, not
// self-registered). What each staff role may do is decided by the permission
// map in internal/api/middleware/permissions.go.
func IsStaffRole(role UserRole) bool {
	return role == RoleAdmin || role == RoleMediator || role == RoleSupport || role == RoleSeniorMediator
}

type KYCStatus string

const (
	KYCPending              KYCStatus = "pending"
	KYCApproved             KYCStatus = "approved"
	KYCRejected             KYCStatus = "rejected"
	KYCManualReviewRequired KYCStatus = "manual_review_required"
)

type PaymentMethodType string

const (
	PaymentMethodTypeCard   PaymentMethodType = "card"
	PaymentMethodTypeBank   PaymentMethodType = "bank"
	PaymentMethodTypeWallet PaymentMethodType = "wallet"
)

type DeviceCondition string

const (
	ConditionMint    DeviceCondition = "mint"
	ConditionGood    DeviceCondition = "good"
	ConditionFair    DeviceCondition = "fair"
	ConditionSalvage DeviceCondition = "salvage"
)

type ListingStatus string

const (
	ListingDraft   ListingStatus = "draft"
	ListingLive    ListingStatus = "live"
	ListingLocked  ListingStatus = "locked"
	ListingSold    ListingStatus = "sold"
	ListingRemoved ListingStatus = "removed"
)

type FulfillmentMethod string

const (
	FulfillmentShipping     FulfillmentMethod = "shipping"
	FulfillmentLocalHandoff FulfillmentMethod = "local_handoff"
	// FulfillmentPark is delivery through a motor park: a driver carries the
	// parcel and the buyer collects it at the arrival park. There is no
	// tracking number, only the parks and the driver's details.
	FulfillmentPark FulfillmentMethod = "park"
)

// ValidFulfillment reports whether m is a delivery method we support.
func ValidFulfillment(m FulfillmentMethod) bool {
	return m == FulfillmentShipping || m == FulfillmentPark || m == FulfillmentLocalHandoff
}

// DeliveryFeeMode says how the buyer pays for delivery.
type DeliveryFeeMode string

const (
	// DeliveryFeeAtCheckout: the seller's delivery fee is paid with the order,
	// held in escrow, paid to the seller on release and refunded with the item.
	DeliveryFeeAtCheckout DeliveryFeeMode = "checkout"
	// DeliveryFeeOnCollection: the buyer pays the driver or park when
	// collecting. No delivery money passes through Scrowpoint.
	DeliveryFeeOnCollection DeliveryFeeMode = "on_collection"
)

// MaxDeliveryFee caps the delivery fee a seller can set, in naira.
const MaxDeliveryFee = 100000.0

// ParkDelivery is what the seller records when sending through a motor park.
// The driver's phone is shown only to the buyer and seller of the order.
type ParkDelivery struct {
	DepartPark  string `json:"departPark"`
	ArrivalPark string `json:"arrivalPark"`
	DriverName  string `json:"driverName"`
	DriverPhone string `json:"driverPhone"`
}

type EscrowState string

// Why an order was cancelled (Order.CancelReason). Buyer and expired are
// unpaid orders; seller is a paid order the seller cancelled before shipping
// (it ends refunded, with SellerCancelReason saying why).
const (
	CancelReasonBuyer   = "buyer_cancelled"
	CancelReasonExpired = "payment_window_expired"
	CancelReasonSeller  = "seller_cancelled"
	// CancelReasonMutual: both sides agreed to cancel a paid order before it
	// was sent (it ends refunded, with the fee, and no strike).
	CancelReasonMutual = "mutual"
)

// CancelRequest is one side asking the other to cancel a paid order before
// it is sent. Status is one of the CancelRequest* values.
type CancelRequest struct {
	ID      uuid.UUID `json:"id"`
	OrderID uuid.UUID `json:"orderId"`
	// From is who asked: "buyer" or "seller".
	From       string     `json:"from"`
	FromUserID uuid.UUID  `json:"fromUserId"`
	Note       string     `json:"note,omitempty"`
	Status     string     `json:"status"`
	CreatedAt  time.Time  `json:"createdAt"`
	ExpiresAt  time.Time  `json:"expiresAt"`
	AnsweredAt *time.Time `json:"answeredAt,omitempty"`
}

const (
	CancelRequestOpen      = "open"
	CancelRequestAccepted  = "accepted"
	CancelRequestDeclined  = "declined"
	CancelRequestWithdrawn = "withdrawn"
	// CancelRequestExpired: nobody answered in 24 hours.
	CancelRequestExpired = "expired"
	// CancelRequestClosed: the order was sent, cancelled or disputed first.
	CancelRequestClosed = "closed"
)

// Why the seller cancelled a paid order (Order.SellerCancelReason). Other
// needs the seller's own words (Order.SellerCancelNote).
const (
	SellerCancelSoldElsewhere = "sold_elsewhere"
	SellerCancelDamaged       = "damaged_or_faulty"
	SellerCancelCantShip      = "cant_ship"
	SellerCancelOther         = "other"
)

// ValidSellerCancelReason reports whether r is one of the seller's reasons.
func ValidSellerCancelReason(r string) bool {
	switch r {
	case SellerCancelSoldElsewhere, SellerCancelDamaged, SellerCancelCantShip, SellerCancelOther:
		return true
	}
	return false
}

// SellerStrike is one paid order the seller cancelled. Strikes in the last
// 90 days that staff haven't removed count towards pausing their listings.
type SellerStrike struct {
	ID        uuid.UUID `json:"id"`
	SellerID  uuid.UUID `json:"sellerId"`
	OrderID   uuid.UUID `json:"orderId"`
	Reason    string    `json:"reason"`
	CreatedAt time.Time `json:"createdAt"`
	// RemovedAt, RemovedBy and RemovalNote: staff took the strike away.
	RemovedAt   *time.Time `json:"removedAt,omitempty"`
	RemovedBy   *uuid.UUID `json:"removedBy,omitempty"`
	RemovalNote string     `json:"removalNote,omitempty"`
	// RemovedByName is the staff member's name. Never stored: staff screens
	// fill it in on a copy (SellerStrikesForStaff).
	RemovedByName string `json:"removedByName,omitempty"`
}

const (
	EscrowStateCreated          EscrowState = "created"
	EscrowStatePendingPayment   EscrowState = "pending_payment"
	EscrowStateFundsHeld        EscrowState = "funds_held"
	EscrowStateInTransit        EscrowState = "in_transit"
	EscrowStateInspectionPeriod EscrowState = "inspection_period"
	EscrowStateCompleted        EscrowState = "completed"
	EscrowStateDisputed         EscrowState = "disputed"
	EscrowStateRefunded         EscrowState = "refunded"
	EscrowStateReleasedManual   EscrowState = "released_manual"
	// EscrowStateCancelled: the order was never paid. The buyer cancelled it,
	// or it lapsed after 24 hours, and its listing went back on sale.
	EscrowStateCancelled EscrowState = "cancelled"
)

type PaymentMethod string

const (
	PaymentMethodCard   PaymentMethod = "card"
	PaymentMethodBank   PaymentMethod = "bank"
	PaymentMethodCrypto PaymentMethod = "crypto"
	PaymentMethodWallet PaymentMethod = "wallet"
)

type PaymentStatus string

const (
	PaymentStatusPending PaymentStatus = "pending"
	PaymentStatusFunded  PaymentStatus = "funded"
	PaymentStatusFailed  PaymentStatus = "failed"
	PaymentStatusPaidOut PaymentStatus = "paid_out"
)

type EscrowTxType string

const (
	EscrowTxDeposit     EscrowTxType = "deposit"
	EscrowTxPlatformFee EscrowTxType = "platform_fee"
	EscrowTxGatewayFee  EscrowTxType = "gateway_fee"
	EscrowTxRelease     EscrowTxType = "release"
	EscrowTxRefund      EscrowTxType = "refund"
	EscrowTxSplit       EscrowTxType = "split"
)

type DisputeStatus string

const (
	DisputeStatusOpen               DisputeStatus = "open"
	DisputeStatusEvidenceCollection DisputeStatus = "evidence_collection"
	DisputeStatusSellerReview       DisputeStatus = "seller_review"
	DisputeStatusAdminMediation     DisputeStatus = "admin_mediation"
	DisputeStatusResolved           DisputeStatus = "resolved"
	DisputeStatusAppealed           DisputeStatus = "appealed"
)

type MediationOutcome string

const (
	MediationOutcomeRefundBuyer     MediationOutcome = "refund_buyer"
	MediationOutcomeReleaseToSeller MediationOutcome = "release_to_seller"
	// MediationOutcomeSplit: a mediator ruled a partial refund of an amount
	// they set; the buyer keeps the device. (The name predates D5, when it
	// was a fixed 50/50.)
	MediationOutcomeSplit MediationOutcome = "split"
	// MediationOutcomePartialRefund: both sides accepted an offer of part of
	// the item price back and the buyer kept the device (D5).
	MediationOutcomePartialRefund MediationOutcome = "partial_refund"
)

type EvidenceType string

const (
	EvidenceTypePhoto    EvidenceType = "photo"
	EvidenceTypeVideo    EvidenceType = "video"
	EvidenceTypeTracking EvidenceType = "tracking"
)

type AppealStatus string

const (
	AppealStatusPending    AppealStatus = "pending"
	AppealStatusUpheld     AppealStatus = "upheld"
	AppealStatusOverturned AppealStatus = "overturned"
)

type NotificationChannel string

const (
	NotificationChannelInApp NotificationChannel = "in_app"
	NotificationChannelEmail NotificationChannel = "email"
)

type ReportTargetType string

const (
	ReportTargetUser    ReportTargetType = "user"
	ReportTargetListing ReportTargetType = "listing"
)

type ReportStatus string

const (
	ReportStatusOpen      ReportStatus = "open"
	ReportStatusReviewed  ReportStatus = "reviewed" // an admin acted on it
	ReportStatusDismissed ReportStatus = "dismissed"
)

// ReportCategory is what a report is about.
type ReportCategory string

const (
	ReportStolen      ReportCategory = "stolen"       // the device may be stolen
	ReportCounterfeit ReportCategory = "counterfeit"  // fake or refurbished sold as original
	ReportMisleading  ReportCategory = "misleading"   // photos or details don't match the device
	ReportOffPlatform ReportCategory = "off_platform" // asked to pay or talk outside Scrowpoint
	ReportAbusive     ReportCategory = "abusive"      // threats, harassment or hate
	ReportOther       ReportCategory = "other"
)

// ReportOutcome is what an admin did about a report.
type ReportOutcome string

const (
	ReportOutcomeDismissed      ReportOutcome = "dismissed"       // nothing wrong found
	ReportOutcomeListingRemoved ReportOutcome = "listing_removed" // the listing was taken down
	ReportOutcomeUserSuspended  ReportOutcome = "user_suspended"  // the account was suspended
	ReportOutcomeResolved       ReportOutcome = "resolved"        // handled another way, e.g. the seller fixed the listing
)

type PayoutStatus string

const (
	PayoutStatusPending    PayoutStatus = "pending"
	PayoutStatusProcessing PayoutStatus = "processing"
	PayoutStatusCompleted  PayoutStatus = "completed"
	PayoutStatusFailed     PayoutStatus = "failed"
	// PayoutStatusHeld: can't be sent yet (no usable bank account, identity
	// not verified, recovery hold, Paystack not set up). Retried by itself.
	PayoutStatusHeld PayoutStatus = "held"
)

// RefundStatus is where a refund to the buyer's card or bank is.
type RefundStatus string

const (
	RefundStatusPending    RefundStatus = "pending"    // decided, not sent to Paystack yet
	RefundStatusProcessing RefundStatus = "processing" // Paystack accepted it
	RefundStatusCompleted  RefundStatus = "completed"  // Paystack says it's processed
	RefundStatusFailed     RefundStatus = "failed"     // Paystack refused or failed it; an admin retries
	RefundStatusHeld       RefundStatus = "held"       // can't be sent (e.g. no Paystack payment); an admin handles it
)

type User struct {
	ID           uuid.UUID `json:"id" db:"id"`
	Role         UserRole  `json:"role" db:"role"`
	Email        string    `json:"email" db:"email"`
	PasswordHash string    `json:"-" db:"password_hash"`
	// PasswordUnset: the account was made by Google or Facebook sign-in (or
	// claimed by one) and has only a random password nobody knows, until the
	// owner sets one. Accounts made before 9 Dec 2026 don't have this set.
	PasswordUnset bool   `json:"passwordUnset,omitempty" db:"password_unset"`
	Name          string `json:"name" db:"name"`
	Phone         string `json:"phone,omitempty" db:"phone"`
	Location      string `json:"location,omitempty" db:"location"`
	AvatarURL     string `json:"avatarUrl,omitempty" db:"avatar_url"`
	// LegalName is the name on the user's ID record, set from Smile ID when
	// verification passes. Empty until then.
	LegalName           string     `json:"legalName,omitempty" db:"legal_name"`
	LegalNameVerifiedAt *time.Time `json:"legalNameVerifiedAt,omitempty" db:"legal_name_verified_at"`
	// TwoFactorEnabled: sign-in and payouts need an authenticator code.
	TwoFactorEnabled bool `json:"twoFactorEnabled" db:"two_factor_enabled"`
	// SessionIdleLock: sessions end after 30 minutes without activity.
	SessionIdleLock bool `json:"sessionIdleLock" db:"session_idle_lock"`
	// PayoutHoldUntil: withdrawals and payout-account changes are frozen until
	// then (set for 72 hours after a lost-authenticator account recovery).
	PayoutHoldUntil *time.Time `json:"payoutHoldUntil,omitempty" db:"payout_hold_until"`
	// RecoveryIdentityCheck: after an account recovery, the next ID check must
	// verify the same legal name before the account is trusted again.
	RecoveryIdentityCheck bool `json:"recoveryIdentityCheck,omitempty" db:"recovery_identity_check"`
	// StoreName is the public merchant name shown on listings.
	StoreName string `json:"storeName,omitempty" db:"store_name"`
	// FoundingMemberSince is when the account claimed a Founding Cohort 01
	// invite from the waitlist. Nil for everyone else.
	FoundingMemberSince *time.Time `json:"foundingMemberSince,omitempty" db:"founding_member_since"`
	// ReferralCode is the account's own invite code. A founding member keeps
	// their waitlist code; other accounts get one the first time they ask.
	ReferralCode string `json:"referralCode,omitempty" db:"referral_code"`
	// ReferredByCode is the invite code this account signed up with. It is
	// set once, in the account's first days, and never changed.
	ReferredByCode string    `json:"referredByCode,omitempty" db:"referred_by_code"`
	KYCStatus      KYCStatus `json:"kycStatus" db:"kyc_status"`
	RatingAvg      float64   `json:"ratingAvg" db:"rating_avg"`
	RatingCount    int       `json:"ratingCount" db:"rating_count"`
	IsSuspended    bool      `json:"isSuspended" db:"is_suspended"`
	// ListingsPausedAt: the seller cancelled 3 paid orders in 90 days, so
	// their listings are hidden and they can't publish until staff remove a
	// strike. Nil when not paused.
	ListingsPausedAt *time.Time `json:"listingsPausedAt,omitempty" db:"-"`
	// RulingLimit is the highest item price a mediator can rule on without
	// a senior mediator's approval (0 means the default). Mediators only.
	RulingLimit     float64    `json:"rulingLimit,omitempty" db:"-"`
	EmailVerifiedAt *time.Time `json:"emailVerifiedAt,omitempty" db:"email_verified_at"`
	// WelcomeEmailSentAt is when the welcome email went out (once per account).
	WelcomeEmailSentAt *time.Time `json:"welcomeEmailSentAt,omitempty" db:"-"`
	TermsAcceptedAt    *time.Time `json:"termsAcceptedAt,omitempty" db:"terms_accepted_at"`
	TermsVersion       string     `json:"termsVersion,omitempty" db:"terms_version"`
	CreatedAt          time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt          time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt          *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

type UserVerification struct {
	ID              uuid.UUID `json:"id" db:"id"`
	UserID          uuid.UUID `json:"userId" db:"user_id"`
	ProviderRef     string    `json:"providerRef" db:"provider_ref"`
	Status          KYCStatus `json:"status" db:"status"`
	RejectionReason string    `json:"rejectionReason,omitempty" db:"rejection_reason"`
	Metadata        []byte    `json:"metadata,omitempty" db:"metadata"`
	// ReviewedBy and ReviewedAt say which staff member made the manual
	// decision on this check, and when. Empty for checks the provider decided.
	ReviewedBy *uuid.UUID `json:"reviewedBy,omitempty" db:"reviewed_by"`
	ReviewedAt *time.Time `json:"reviewedAt,omitempty" db:"reviewed_at"`
	CreatedAt  time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt  time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt  *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

type SavedPaymentMethod struct {
	ID                        uuid.UUID         `json:"id" db:"id"`
	UserID                    uuid.UUID         `json:"userId" db:"user_id"`
	Type                      PaymentMethodType `json:"type" db:"type"`
	MaskedDetails             string            `json:"maskedDetails" db:"masked_details"`
	IsDefault                 bool              `json:"isDefault" db:"is_default"`
	ProviderAuthorizationCode string            `json:"-" db:"provider_authorization_code"`
	BankName                  string            `json:"bankName,omitempty" db:"bank_name"`
	AccountNumberLast4        string            `json:"accountNumberLast4,omitempty" db:"account_number_last4"`
	// Payout bank accounts: what the bank says the account is called, and
	// whether that matched the owner's verified legal name.
	BankCode        string `json:"bankCode,omitempty" db:"bank_code"`
	AccountName     string `json:"accountName,omitempty" db:"account_name"`
	NameMatchStatus string `json:"nameMatchStatus,omitempty" db:"name_match_status"`
	NameMatchNote   string `json:"nameMatchNote,omitempty" db:"name_match_note"`
	ResolvedBy      string `json:"resolvedBy,omitempty" db:"resolved_by"`
	// AccountType is "personal" (in the owner's own name) or "business" (in
	// the name of a business the owner verified with CAC). Empty means personal.
	AccountType string `json:"accountType,omitempty" db:"account_type"`
	// Payout account safety hold (services/payout_account_hold.go). TrustedAt
	// is when the account became trusted: a payout to it succeeded, the owner
	// confirmed it with an emailed code, or it was their first bank account.
	// PayoutHoldUntil is when payouts to an untrusted account may start; it
	// is set when the account is added or made the default.
	TrustedAt       *time.Time `json:"trustedAt,omitempty" db:"trusted_at"`
	PayoutHoldUntil *time.Time `json:"payoutHoldUntil,omitempty" db:"payout_hold_until"`
	CreatedAt       time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt       time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt       *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

// Business types, as CAC registers them (and Smile ID names them).
const (
	BusinessTypeBusinessName = "bn" // a registered business name (sole proprietor or partnership)
	BusinessTypeCompany      = "co" // a private or public limited company
	BusinessTypeTrustees     = "it" // incorporated trustees (NGOs, associations)
)

// Business verification states.
const (
	BusinessVerified = "verified" // CAC lists the business and the seller among its people
	BusinessReview   = "review"   // waiting for an admin to check it on CAC
	BusinessRejected = "rejected" // an admin couldn't confirm it
)

// BusinessVerification is a seller's CAC-registered business. Payouts may go
// to a bank account in the business's name once it's verified: the seller's
// verified ID name must be among the directors, proprietors or trustees CAC
// lists, or an admin must have checked it.
type BusinessVerification struct {
	ID                 uuid.UUID `json:"id"`
	UserID             uuid.UUID `json:"userId"`
	BusinessType       string    `json:"businessType"`
	RegistrationNumber string    `json:"registrationNumber"`
	// BusinessName is the registered name: CAC's when it was checked
	// automatically, the seller's own until an admin confirms it.
	BusinessName string `json:"businessName"`
	Status       string `json:"status"`
	// Source is how it was checked: "smile_id" (CAC via Smile ID), "admin"
	// or "test" (local testing without Smile ID).
	Source string `json:"source,omitempty"`
	// People are the directors, proprietors and trustees CAC lists.
	People     []string   `json:"people,omitempty"`
	Note       string     `json:"note,omitempty"`
	SmileJobID string     `json:"smileJobId,omitempty"`
	ReviewedBy *uuid.UUID `json:"reviewedBy,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
}

type Listing struct {
	ID            uuid.UUID       `json:"id" db:"id"`
	SellerID      uuid.UUID       `json:"sellerId" db:"seller_id"`
	Category      string          `json:"category" db:"category"`
	Brand         string          `json:"brand" db:"brand"`
	Model         string          `json:"model" db:"model"`
	SKU           string          `json:"sku" db:"sku"`
	Condition     DeviceCondition `json:"condition" db:"condition"`
	Price         float64         `json:"price" db:"price"`
	Currency      string          `json:"currency" db:"currency"`
	EscrowTerms   string          `json:"escrowTerms" db:"escrow_terms"`
	Description   string          `json:"description,omitempty" db:"description"`
	Storage       string          `json:"storage,omitempty" db:"storage"`
	Color         string          `json:"color,omitempty" db:"color"`
	BatteryHealth int             `json:"batteryHealth,omitempty" db:"battery_health"`
	// Facts buyers see (context_docs/18_listing_details.md). All optional on
	// older listings. Origin is one of the services.ListingOrigins values;
	// Faults, Repairs and InTheBox come from fixed lists; WarrantyUntil is
	// "YYYY-MM"; Specs holds the per-category answers (values are strings,
	// numbers as digit strings). The lists and their checks live in
	// services/listing_specs.go.
	Origin        string            `json:"origin,omitempty" db:"-"`
	Faults        []string          `json:"faults,omitempty" db:"-"`
	Repairs       []string          `json:"repairs,omitempty" db:"-"`
	InTheBox      []string          `json:"inTheBox,omitempty" db:"-"`
	WarrantyUntil string            `json:"warrantyUntil,omitempty" db:"-"`
	Specs         map[string]string `json:"specs,omitempty" db:"-"`
	// IMEI is the full IMEI or serial number. Public listing responses blank
	// it (see PublicCopy) and show only ImeiLast4; the seller and the buyer of
	// an order see it in full.
	IMEI              string            `json:"imei,omitempty" db:"imei"`
	IMEILast4         string            `json:"imeiLast4,omitempty" db:"imei_last4"`
	IMEIVerified      bool              `json:"imeiVerified" db:"imei_verified"`
	LocationCity      string            `json:"locationCity,omitempty" db:"location_city"`
	LocationState     string            `json:"locationState,omitempty" db:"location_state"`
	Status            ListingStatus     `json:"status" db:"status"`
	FulfillmentMethod FulfillmentMethod `json:"fulfillmentMethod" db:"fulfillment_method"`
	// Delivery (see context_docs/16_delivery_methods.md). DeliveryMethods are
	// the methods the seller accepts; empty means only FulfillmentMethod.
	// The fees apply when DeliveryFeeMode is "checkout": one within the
	// seller's state and one to other states.
	DeliveryMethods       []FulfillmentMethod `json:"deliveryMethods,omitempty" db:"-"`
	DeliveryFeeMode       DeliveryFeeMode     `json:"deliveryFeeMode,omitempty" db:"-"`
	DeliveryFeeSameState  float64             `json:"deliveryFeeSameState,omitempty" db:"-"`
	DeliveryFeeOtherState float64             `json:"deliveryFeeOtherState,omitempty" db:"-"`
	Media                 []ListingMedia      `json:"media,omitempty" db:"-"`
	Seller                *PublicSeller       `json:"seller,omitempty" db:"-"`
	// TakenDownAt is set when an admin takes the listing down after a
	// report; the seller sees TakeDownReason and can't relist it.
	TakenDownAt    *time.Time `json:"takenDownAt,omitempty" db:"taken_down_at"`
	TakeDownReason string     `json:"takeDownReason,omitempty" db:"take_down_reason"`
	// RefundedBackAt is set when the listing came off sale because its
	// order was refunded: the seller checks the device and relists it.
	// Cleared when it goes back on sale.
	RefundedBackAt *time.Time `json:"refundedBackAt,omitempty" db:"-"`
	CreatedAt      time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt      time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt      *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

// Methods returns the delivery methods the listing accepts.
func (l Listing) Methods() []FulfillmentMethod {
	if len(l.DeliveryMethods) > 0 {
		return l.DeliveryMethods
	}
	if l.FulfillmentMethod != "" {
		return []FulfillmentMethod{l.FulfillmentMethod}
	}
	return []FulfillmentMethod{FulfillmentShipping}
}

// Accepts reports whether the listing accepts delivery method m.
func (l Listing) Accepts(m FulfillmentMethod) bool {
	for _, have := range l.Methods() {
		if have == m {
			return true
		}
	}
	return false
}

// NeedsBuyerState reports whether the delivery fee for method m depends on
// the buyer's state.
func (l Listing) NeedsBuyerState(m FulfillmentMethod) bool {
	return m != FulfillmentLocalHandoff && l.DeliveryFeeMode == DeliveryFeeAtCheckout &&
		l.DeliveryFeeSameState != l.DeliveryFeeOtherState
}

// DeliveryFeeFor is the delivery fee the buyer pays at checkout for method m
// to buyerState: nothing in person or when paid on collection.
func (l Listing) DeliveryFeeFor(m FulfillmentMethod, buyerState string) float64 {
	if m == FulfillmentLocalHandoff || l.DeliveryFeeMode != DeliveryFeeAtCheckout {
		return 0
	}
	if SameState(buyerState, l.LocationState) {
		return l.DeliveryFeeSameState
	}
	return l.DeliveryFeeOtherState
}

// SameState compares two Nigerian state names, ignoring case and a trailing
// "State" ("Lagos State" and "lagos" match; "FCT" and "Abuja" too).
func SameState(a, b string) bool {
	norm := func(s string) string {
		s = strings.ToLower(strings.TrimSpace(s))
		s = strings.TrimSpace(strings.TrimSuffix(s, "state"))
		switch s {
		case "fct", "abuja", "federal capital territory", "fct abuja", "abuja fct":
			return "fct"
		}
		return s
	}
	na, nb := norm(a), norm(b)
	return na != "" && na == nb
}

// PublicCopy returns the listing as anyone may see it: without the full IMEI.
func (l Listing) PublicCopy() Listing {
	l.IMEI = ""
	return l
}

// PublicSeller is what buyers see about a seller on a listing. It never holds
// contact details, legal names or account settings.
type PublicSeller struct {
	ID          uuid.UUID `json:"id"`
	DisplayName string    `json:"displayName"`
	Verified    bool      `json:"verified"`
	RatingAvg   float64   `json:"ratingAvg"`
	RatingCount int       `json:"ratingCount"`
	MemberSince time.Time `json:"memberSince"`
}

// NewPublicSeller builds the public view of a seller: their store name, or
// else their first name.
func NewPublicSeller(u *User) *PublicSeller {
	if u == nil {
		return nil
	}
	name := strings.TrimSpace(u.StoreName)
	if name == "" {
		if fields := strings.Fields(u.Name); len(fields) > 0 {
			name = fields[0]
		}
	}
	if name == "" {
		name = "Scrowpoint seller"
	}
	return &PublicSeller{
		ID:          u.ID,
		DisplayName: name,
		Verified:    u.KYCStatus == KYCApproved && !u.IsSuspended,
		RatingAvg:   publicRating(u),
		RatingCount: u.RatingCount,
		MemberSince: u.CreatedAt,
	}
}

type ListingMedia struct {
	ID        uuid.UUID `json:"id" db:"id"`
	ListingID uuid.UUID `json:"listingId" db:"listing_id"`
	MediaURL  string    `json:"mediaUrl" db:"media_url"`
	MediaType string    `json:"mediaType" db:"media_type"`
	SortOrder int       `json:"sortOrder" db:"sort_order"`
	// DurationSec is how long a "video" is, in whole seconds (as the
	// browser recorded it).
	DurationSec int `json:"durationSec,omitempty" db:"duration_sec"`
	// PosterURL and PlaybackURL are a video's poster image and smaller
	// 720p copy, once the media service has made them; until then pages use
	// MediaURL (and the first photo as the poster).
	PosterURL   string     `json:"posterUrl,omitempty" db:"-"`
	PlaybackURL string     `json:"playbackUrl,omitempty" db:"-"`
	CreatedAt   time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt   time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt   *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

type Order struct {
	ID                uuid.UUID         `json:"id" db:"id"`
	ListingID         uuid.UUID         `json:"listingId" db:"listing_id"`
	BuyerID           uuid.UUID         `json:"buyerId" db:"buyer_id"`
	FulfillmentMethod FulfillmentMethod `json:"fulfillmentMethod" db:"fulfillment_method"`
	EscrowState       EscrowState       `json:"escrowState" db:"escrow_state"`
	ItemPrice         float64           `json:"itemPrice" db:"item_price"`
	// ChatPaused: a mediator has the case, so the two sides can't message each
	// other. Worked out for GET /api/orders/{id}; never saved.
	ChatPaused bool `json:"chatPaused,omitempty" db:"-"`
	// DeliveryFee is the seller's delivery fee paid at checkout. It is held in
	// escrow with the item price: paid to the seller on release, refunded to
	// the buyer with the item. Zero when delivery is paid on collection or in
	// person. DeliveryState is the buyer's state it was priced for.
	DeliveryFee     float64         `json:"deliveryFee,omitempty" db:"-"`
	DeliveryFeeMode DeliveryFeeMode `json:"deliveryFeeMode,omitempty" db:"-"`
	DeliveryState   string          `json:"deliveryState,omitempty" db:"-"`
	// PlatformFee is the escrow fee the buyer pays: FeeBeforeDiscount less
	// FeeDiscount and FeeCreditUsed.
	PlatformFee float64 `json:"platformFee" db:"platform_fee"`
	GatewayFee  float64 `json:"gatewayFee" db:"gateway_fee"`
	TotalAmount float64 `json:"totalAmount" db:"total_amount"`
	Currency    string  `json:"currency" db:"currency"`
	// Rewards (W6), fixed when the order is created. FeeDiscountKind is
	// "founding" (first purchase fee-free) or "referral" (friend's 50% off).
	FeeBeforeDiscount float64 `json:"feeBeforeDiscount,omitempty" db:"fee_before_discount"`
	FeeDiscount       float64 `json:"feeDiscount,omitempty" db:"fee_discount"`
	FeeDiscountKind   string  `json:"feeDiscountKind,omitempty" db:"fee_discount_kind"`
	FeeCreditUsed     float64 `json:"feeCreditUsed,omitempty" db:"fee_credit_used"`
	// Money owed when escrow ends (M3/M4): what Paystack transfers to the
	// seller and refunds to the buyer. Set by the release, refund or split;
	// zero means nothing is owed (and orders settled before M3 stay as they were).
	SellerPayoutAmount float64 `json:"sellerPayoutAmount,omitempty" db:"seller_payout_amount"`
	BuyerRefundAmount  float64 `json:"buyerRefundAmount,omitempty" db:"buyer_refund_amount"`
	RefundIncludesFee  bool    `json:"refundIncludesFee,omitempty" db:"refund_includes_fee"`
	// RefundAgreed: the buyer accepted the seller's offer of part of the
	// item price back and kept the device (D5), rather than a mediator's split.
	RefundAgreed        bool       `json:"refundAgreed,omitempty" db:"refund_agreed"`
	InspectionExpiresAt *time.Time `json:"inspectionExpiresAt,omitempty" db:"inspection_expires_at"`
	ShippingLabelURL    string     `json:"shippingLabelUrl,omitempty" db:"shipping_label_url"`
	TrackingNumber      string     `json:"trackingNumber,omitempty" db:"tracking_number"`
	TrackingCarrier     string     `json:"trackingCarrier,omitempty" db:"tracking_carrier"`
	DeliveredAt         *time.Time `json:"deliveredAt,omitempty" db:"delivered_at"`
	// Shipping proof, recorded when the seller marks the order shipped: photos
	// of the packed device with its IMEI label or *#06# screen (private
	// storage keys), and the last 4 digits of the IMEI or serial the seller
	// read off the device as they packed it. A return is checked against it.
	ShippedAt        *time.Time `json:"shippedAt,omitempty" db:"shipped_at"`
	PackingPhotoKeys []string   `json:"packingPhotoKeys,omitempty" db:"-"`
	ShippedIMEILast4 string     `json:"shippedImeiLast4,omitempty" db:"shipped_imei_last4"`
	// Park is set when the order went through a motor park.
	Park *ParkDelivery `json:"park,omitempty" db:"-"`
	// Courier is set when Scrowpoint books the courier (DeliveryFeeCourier, D6).
	Courier     *CourierShipment `json:"courier,omitempty" db:"-"`
	CompletedAt *time.Time       `json:"completedAt,omitempty" db:"completed_at"`
	// InspectionReminderSentAt is when the buyer was emailed that their
	// inspection ends soon, so the reminder goes once.
	InspectionReminderSentAt *time.Time `json:"inspectionReminderSentAt,omitempty" db:"inspection_reminder_sent_at"`
	// CancelledAt and CancelReason are set when an unpaid order is cancelled
	// (CancelReasonBuyer or CancelReasonExpired), or when the seller cancels
	// a paid one before shipping (CancelReasonSeller; the order is refunded).
	CancelledAt  *time.Time `json:"cancelledAt,omitempty" db:"cancelled_at"`
	CancelReason string     `json:"cancelReason,omitempty" db:"cancel_reason"`
	// SellerCancelReason is the seller's reason (SellerCancelSoldElsewhere...)
	// and SellerCancelNote their words for "other", contact details hidden.
	SellerCancelReason string `json:"sellerCancelReason,omitempty" db:"-"`
	SellerCancelNote   string `json:"sellerCancelNote,omitempty" db:"-"`
	// PaidAt is when the payment reached escrow, and ShipBy the seller's
	// deadline to send it (paid + 3 days, moved by an extension). The two
	// reminder times are when the seller was told 24 and 6 hours were left,
	// so each goes once (ship_deadline.go in services).
	PaidAt              *time.Time `json:"paidAt,omitempty" db:"-"`
	ShipBy              *time.Time `json:"shipBy,omitempty" db:"-"`
	ShipByReminded24hAt *time.Time `json:"shipByReminded24hAt,omitempty" db:"-"`
	ShipByReminded6hAt  *time.Time `json:"shipByReminded6hAt,omitempty" db:"-"`
	// ShipExtension is the seller's one request for 2 more days; ShipCancel
	// the cancel for a missed deadline (cancel_pending and how it ended).
	ShipExtension *ShipExtension `json:"shipExtension,omitempty" db:"-"`
	ShipCancel    *ShipCancel    `json:"shipCancel,omitempty" db:"-"`
	Listing       *Listing       `json:"listing,omitempty" db:"-"`
	// ListingSnapshot is what the seller promised when the order was created (E7); unlike Listing it never changes. Nil on older orders.
	ListingSnapshot *ListingSnapshot `json:"listingSnapshot,omitempty" db:"-"`
	Buyer           *User            `json:"buyer,omitempty" db:"-"`
	// BuyerName is the buyer's first name, which is all the seller is shown.
	BuyerName string     `json:"buyerName,omitempty" db:"-"`
	CreatedAt time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

// SellerAmount is what the seller is paid on release: the item price plus
// the delivery fee paid at checkout, except when Scrowpoint paid the courier
// for the label (CourierLabelPaid), when the fee is Scrowpoint's. A refund
// pays back EscrowHeld.
func (o Order) SellerAmount() float64 {
	if o.CourierLabelPaid() {
		return roundToCent(o.ItemPrice)
	}
	return roundToCent(o.ItemPrice + o.DeliveryFee)
}

type Payment struct {
	ID                 uuid.UUID     `json:"id" db:"id"`
	OrderID            uuid.UUID     `json:"orderId" db:"order_id"`
	Amount             float64       `json:"amount" db:"amount"`
	Currency           string        `json:"currency" db:"currency"`
	Method             PaymentMethod `json:"method" db:"method"`
	Status             PaymentStatus `json:"status" db:"status"`
	GatewayReference   string        `json:"gatewayReference,omitempty" db:"gateway_reference"`
	PaystackAccessCode string        `json:"paystackAccessCode,omitempty" db:"paystack_access_code"`
	PaidAt             *time.Time    `json:"paidAt,omitempty" db:"paid_at"`
	CreatedAt          time.Time     `json:"createdAt" db:"created_at"`
	UpdatedAt          time.Time     `json:"updatedAt" db:"updated_at"`
	DeletedAt          *time.Time    `json:"deletedAt,omitempty" db:"deleted_at"`
}

// Refund is money going back to the buyer's card or bank through Paystack.
type Refund struct {
	ID          uuid.UUID    `json:"id" db:"id"`
	OrderID     uuid.UUID    `json:"orderId" db:"order_id"`
	BuyerID     uuid.UUID    `json:"buyerId" db:"buyer_id"`
	Amount      float64      `json:"amount" db:"amount"`
	Currency    string       `json:"currency" db:"currency"`
	IncludesFee bool         `json:"includesFee" db:"includes_fee"`
	Status      RefundStatus `json:"status" db:"status"`
	// TransactionReference is the Paystack charge being refunded.
	TransactionReference string `json:"transactionReference,omitempty" db:"transaction_reference"`
	// Reference is our reference for the current attempt, sent to Paystack.
	// Paystack accepts a refund reference once, so resending it never refunds
	// twice.
	Reference       string     `json:"reference,omitempty" db:"reference"`
	GatewayRefundID string     `json:"gatewayRefundId,omitempty" db:"gateway_refund_id"`
	FailureReason   string     `json:"failureReason,omitempty" db:"failure_reason"`
	Attempts        int        `json:"attempts" db:"attempts"`
	ProcessedAt     *time.Time `json:"processedAt,omitempty" db:"processed_at"`
	RetriedBy       *uuid.UUID `json:"retriedBy,omitempty" db:"retried_by"` // the admin who last sent it again
	RetriedAt       *time.Time `json:"retriedAt,omitempty" db:"retried_at"`
	CreatedAt       time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt       time.Time  `json:"updatedAt" db:"updated_at"`
}

type EscrowTransaction struct {
	ID              uuid.UUID    `json:"id" db:"id"`
	OrderID         uuid.UUID    `json:"orderId" db:"order_id"`
	Amount          float64      `json:"amount" db:"amount"`
	Currency        string       `json:"currency" db:"currency"`
	TransactionType EscrowTxType `json:"transactionType" db:"transaction_type"`
	FromUserID      *uuid.UUID   `json:"fromUserId,omitempty" db:"from_user_id"`
	ToUserID        *uuid.UUID   `json:"toUserId,omitempty" db:"to_user_id"`
	BalanceAfter    float64      `json:"balanceAfter" db:"balance_after"`
	Reference       string       `json:"reference" db:"reference"`
	Notes           string       `json:"notes,omitempty" db:"notes"`
	CreatedAt       time.Time    `json:"createdAt" db:"created_at"`
}

// EvidenceRequest is a mediator asking one side of a dispute for a named
// item, with a deadline. While it is open (until DueAt) that side may add
// evidence even though the normal evidence window has closed.
type EvidenceRequest struct {
	ID uuid.UUID `json:"id"`
	// Party is "buyer" or "seller": who is asked.
	Party       string     `json:"party"`
	Request     string     `json:"request"`
	RequestedBy uuid.UUID  `json:"requestedBy"`
	CreatedAt   time.Time  `json:"createdAt"`
	DueAt       time.Time  `json:"dueAt"`
	FulfilledAt *time.Time `json:"fulfilledAt,omitempty"` // the asked side added something
	ClosedAt    *time.Time `json:"closedAt,omitempty"`    // the deadline passed (set by the sweep)
}

type Dispute struct {
	ID                     uuid.UUID         `json:"id" db:"id"`
	OrderID                uuid.UUID         `json:"orderId" db:"order_id"`
	ParentDisputeID        *uuid.UUID        `json:"parentDisputeId,omitempty" db:"parent_dispute_id"`
	IssueType              string            `json:"issueType" db:"issue_type"`
	Status                 DisputeStatus     `json:"status" db:"status"`
	MediationOutcome       *MediationOutcome `json:"mediationOutcome,omitempty" db:"mediation_outcome"`
	AssignedAdminID        *uuid.UUID        `json:"assignedAdminId,omitempty" db:"assigned_admin_id"`
	VerdictIssuedBy        *uuid.UUID        `json:"verdictIssuedBy,omitempty" db:"verdict_issued_by"`
	EvidenceDeadline       *time.Time        `json:"evidenceDeadline,omitempty" db:"evidence_deadline"`
	SellerResponseDeadline *time.Time        `json:"sellerResponseDeadline,omitempty" db:"seller_response_deadline"`
	SellerResponseMissedAt *time.Time        `json:"sellerResponseMissedAt,omitempty" db:"seller_response_missed_at"` // the seller didn't respond in time; a mediator decides
	// EvidenceReminderSentAt is when the buyer was reminded the evidence window
	// is closing. Set once, before the reminder is sent, so it never goes twice.
	EvidenceReminderSentAt *time.Time `json:"evidenceReminderSentAt,omitempty" db:"-"`
	// EvidenceRequests are the things a mediator asked one side for, newest
	// last. Kept with the dispute's saved state.
	EvidenceRequests     []EvidenceRequest `json:"evidenceRequests,omitempty" db:"-"`
	ReturnDeadline       *time.Time        `json:"returnDeadline,omitempty" db:"return_deadline"`
	ReturnTrackingNumber string            `json:"returnTrackingNumber,omitempty" db:"return_tracking_number"`
	ReturnLabelURL       string            `json:"returnLabelUrl,omitempty" db:"return_label_url"`
	// The return: where it stands, how the buyer sent it, and what the seller
	// found when it came back.
	ReturnStage     ReturnStage  `json:"returnStage,omitempty" db:"return_stage"`
	ReturnCarrier   string       `json:"returnCarrier,omitempty" db:"return_carrier"`
	ReturnShippedAt *time.Time   `json:"returnShippedAt,omitempty" db:"return_shipped_at"`
	ReturnPhotoKeys []string     `json:"returnPhotoKeys,omitempty" db:"-"`
	ReturnCheck     *ReturnCheck `json:"returnCheck,omitempty" db:"-"`
	// RulingReturn is set when a mediator's final "refund the buyer" ruling
	// started the return (not the seller accepting one): the refund waits
	// for the item to come back. ReturnCheckDueAt is when the seller's
	// silence after the buyer sent it counts as "arrived as sent", and
	// ReturnMissedAt when the buyer let the 72 hours pass (the money then
	// went to the seller).
	RulingReturn     bool       `json:"rulingReturn,omitempty" db:"-"`
	ReturnCheckDueAt *time.Time `json:"returnCheckDueAt,omitempty" db:"-"`
	ReturnMissedAt   *time.Time `json:"returnMissedAt,omitempty" db:"-"`
	// ReturnCheckReminderSentAt is when the seller was reminded their check
	// is nearly due. Set once, before the reminder goes, so it never goes
	// twice.
	ReturnCheckReminderSentAt *time.Time `json:"returnCheckReminderSentAt,omitempty" db:"-"`
	// ReturnAddressDueAt is when the seller must have given the return
	// address by (48 hours after the return started). The buyer's 72 hours
	// (ReturnDeadline) only start once the address is in. The address itself
	// is never stored on the dispute (DisputeService.returnAddr).
	// ReturnAddressReminderSentAt is when the seller was reminded, once;
	// ReturnAddressMissedAt when the seller let the 48 hours pass and the
	// buyer was refunded without sending it back.
	ReturnAddressDueAt          *time.Time `json:"returnAddressDueAt,omitempty" db:"-"`
	ReturnAddressReminderSentAt *time.Time `json:"returnAddressReminderSentAt,omitempty" db:"-"`
	ReturnAddressMissedAt       *time.Time `json:"returnAddressMissedAt,omitempty" db:"-"`
	// ReturnAddressExtendedAt is when staff gave the seller more time to give
	// the return address (once per return; who and why are in Staff).
	ReturnAddressExtendedAt *time.Time `json:"returnAddressExtendedAt,omitempty" db:"-"`
	MediatorNotes               string     `json:"mediatorNotes,omitempty" db:"mediator_notes"`
	BuyerNotes                  string     `json:"buyerNotes,omitempty" db:"buyer_notes"` // the buyer's words when opening; a ruling overwrites MediatorNotes
	SellerResponseNotes         string     `json:"sellerResponseNotes,omitempty" db:"seller_response_notes"`
	// Offer is the seller offering part of the item price back so the buyer
	// keeps the device instead of returning it (D5).
	Offer *PartialRefundOffer `json:"offer,omitempty" db:"-"`
	// A mediator's ruling waits for the appeal window before money moves.
	// RulingSettlesAt is when it moves if nobody appeals; RulingSettledAt is
	// when it moved. RulingRefundAmount (partial refund) and RulingRefundFee
	// (full refund) say how. RulingSettleError is why the last try failed.
	RulingRefundAmount float64    `json:"rulingRefundAmount,omitempty" db:"-"`
	RulingRefundFee    bool       `json:"rulingRefundFee,omitempty" db:"-"`
	RulingSettlesAt    *time.Time `json:"rulingSettlesAt,omitempty" db:"-"`
	RulingSettledAt    *time.Time `json:"rulingSettledAt,omitempty" db:"-"`
	RulingSettleError  string     `json:"rulingSettleError,omitempty" db:"-"`
	// RulingNoReturnReason is set when the mediator ruled a full refund with
	// no return needed (a counterfeit or unsafe item, or one that costs more
	// to send back than it's worth), and says why.
	RulingNoReturnReason string `json:"rulingNoReturnReason,omitempty" db:"-"`
	// RulingCourierWaived: the mediator chose not to charge the seller the
	// courier cost Scrowpoint paid, and RulingCourierWaiveReason says why.
	// Part of the ruling, so an appeal replaces it with the new ruling's.
	RulingCourierWaived      bool   `json:"rulingCourierWaived,omitempty" db:"-"`
	// RulingCourierCharge: the ruling that stands charges the seller the
	// courier cost (set when it was made; rulings before this existed, and
	// refunds with no ruling, never charge).
	RulingCourierCharge bool `json:"rulingCourierCharge,omitempty" db:"-"`
	RulingCourierWaiveReason string `json:"rulingCourierWaiveReason,omitempty" db:"-"`
	// Staff is what only staff see: escalation, a ruling waiting for a
	// senior's approval, who approved it. Cleared before a dispute is sent
	// to the buyer or seller.
	Staff     *DisputeStaffState `json:"staff,omitempty" db:"-"`
	Evidence  []DisputeEvidence  `json:"evidence,omitempty" db:"-"`
	CreatedAt time.Time          `json:"createdAt" db:"created_at"`
	UpdatedAt time.Time          `json:"updatedAt" db:"updated_at"`
	DeletedAt *time.Time         `json:"deletedAt,omitempty" db:"deleted_at"`
}

// DisputeStaffState is the staff-only side of a case.
type DisputeStaffState struct {
	// Escalated to a senior mediator: when, by whom, why (EscalationReason
	// is complex, fraud, legal or other) and the note.
	EscalatedAt      *time.Time `json:"escalatedAt,omitempty"`
	EscalatedBy      *uuid.UUID `json:"escalatedBy,omitempty"`
	EscalationReason string     `json:"escalationReason,omitempty"`
	EscalationNote   string     `json:"escalationNote,omitempty"`
	// ProposedRuling is a mediator's ruling above their limit, waiting for
	// a senior mediator to approve it or send it back.
	ProposedRuling *ProposedRuling `json:"proposedRuling,omitempty"`
	// SentBack is the senior's note when they last sent a ruling back.
	SentBackNote string     `json:"sentBackNote,omitempty"`
	SentBackAt   *time.Time `json:"sentBackAt,omitempty"`
	SentBackBy   *uuid.UUID `json:"sentBackBy,omitempty"`
	// Who approved the ruling, if it needed approval.
	RulingApprovedBy *uuid.UUID `json:"rulingApprovedBy,omitempty"`
	RulingApprovedAt *time.Time `json:"rulingApprovedAt,omitempty"`
	// RulingByRole is the role of whoever made the ruling, which decides
	// who may decide an appeal of it.
	RulingByRole UserRole `json:"rulingByRole,omitempty"`
	// Who gave the seller more time for the return address, and why.
	ReturnAddressExtendedBy      *uuid.UUID `json:"returnAddressExtendedBy,omitempty"`
	ReturnAddressExtensionReason string     `json:"returnAddressExtensionReason,omitempty"`
	// UnassignedSince is when the case's current spell of being unassigned
	// while waiting on staff (a decision, a ruling to approve, an appeal)
	// began; nil while it's assigned or waiting on someone else.
	// UnassignedAlertedAt is when staff were alerted about that spell (once
	// per spell; cleared with it).
	UnassignedSince     *time.Time `json:"unassignedSince,omitempty"`
	UnassignedAlertedAt *time.Time `json:"unassignedAlertedAt,omitempty"`
}

// ProposedRuling is a ruling waiting for a senior mediator's approval.
type ProposedRuling struct {
	Outcome      MediationOutcome `json:"outcome"`
	RefundAmount float64          `json:"refundAmount,omitempty"`
	RefundFee    bool             `json:"refundFee,omitempty"`
	// NoReturnReason is set when the buyer keeps the item on a full refund.
	NoReturnReason string `json:"noReturnReason,omitempty"`
	// CourierWaiveReason is set when the courier cost isn't charged.
	CourierWaiveReason string    `json:"courierWaiveReason,omitempty"`
	Notes              string    `json:"notes"`
	By                 uuid.UUID `json:"by"`
	At                 time.Time `json:"at"`
}

// OfferStatus is where a partial refund offer stands.
type OfferStatus string

const (
	OfferPending  OfferStatus = "pending"
	OfferAccepted OfferStatus = "accepted"
	OfferDeclined OfferStatus = "declined"
	// OfferExpired: not answered in time, which counts as declining (a
	// mediator decides).
	OfferExpired OfferStatus = "expired"
	// OfferWithdrawn: a mediator ruled while the offer was open.
	OfferWithdrawn OfferStatus = "withdrawn"
)

// Who made a partial refund offer.
const (
	OfferFromSeller   = "seller"
	OfferFromMediator = "mediator"
)

// PartialRefundOffer is part of the item price back to the buyer, who keeps
// the device (D5). The seller offers it and the buyer answers; or a mediator
// suggests it and both sides answer. A no, or no answer by ExpiresAt, leaves
// the case with a mediator.
type PartialRefundOffer struct {
	Amount float64 `json:"amount"`
	Notes  string  `json:"notes,omitempty"`
	// From is OfferFromSeller (also when empty, for older offers) or
	// OfferFromMediator.
	From       string      `json:"from,omitempty"`
	Status     OfferStatus `json:"status"`
	OfferedAt  time.Time   `json:"offeredAt"`
	ExpiresAt  time.Time   `json:"expiresAt"`
	AnsweredAt *time.Time  `json:"answeredAt,omitempty"`
	// When each side said yes. A seller's offer counts as the seller's yes.
	BuyerAcceptedAt  *time.Time `json:"buyerAcceptedAt,omitempty"`
	SellerAcceptedAt *time.Time `json:"sellerAcceptedAt,omitempty"`
	// DeclinedBy is "buyer" or "seller" when Status is declined.
	DeclinedBy string `json:"declinedBy,omitempty"`
}

// FromMediator reports whether a mediator suggested the offer.
func (o *PartialRefundOffer) FromMediator() bool { return o != nil && o.From == OfferFromMediator }

// ReturnStage is where a return stands once the seller accepts fault.
type ReturnStage string

const (
	// The buyer has to send the item back before the return deadline.
	ReturnStageAwaitingReturn ReturnStage = "awaiting_return"
	// The buyer has sent it; the seller checks it when it arrives.
	ReturnStageShipped ReturnStage = "shipped"
	// The seller found the same device in the same condition: buyer refunded.
	ReturnStageAccepted ReturnStage = "accepted"
	// The seller found a different device, or damage: a mediator decides.
	ReturnStageRejected ReturnStage = "rejected"
)

// ReturnCheck is what the seller found when the returned item arrived.
type ReturnCheck struct {
	CheckedAt time.Time `json:"checkedAt"`
	// IMEIFoundLast4 is the last 4 digits of the IMEI or serial on the device
	// that came back; IMEIMatches says whether the whole number matched the
	// one recorded at listing.
	IMEIFoundLast4 string   `json:"imeiFoundLast4"`
	IMEIMatches    bool     `json:"imeiMatches"`
	ConditionOK    bool     `json:"conditionOk"`
	Notes          string   `json:"notes,omitempty"`
	PhotoKeys      []string `json:"photoKeys,omitempty"`
	// NotArrived: the seller says the return never reached them (no device
	// was checked); a mediator decides.
	NotArrived bool `json:"notArrived,omitempty"`
	// SubCaseID is the separate case older checks opened; new checks keep
	// everything on the dispute itself.
	SubCaseID *uuid.UUID `json:"subCaseId,omitempty"`
}

type DisputeEvidence struct {
	ID           uuid.UUID    `json:"id" db:"id"`
	DisputeID    uuid.UUID    `json:"disputeId" db:"dispute_id"`
	SubmittedBy  uuid.UUID    `json:"submittedBy" db:"submitted_by"`
	EvidenceType EvidenceType `json:"evidenceType" db:"evidence_type"`
	MediaURL     string       `json:"mediaUrl" db:"media_url"`
	Description  string       `json:"description,omitempty" db:"description"`
	// RequestID is the mediator's request this item answers, if any. Such
	// items count against that request's own allowance, not the general cap.
	RequestID *uuid.UUID `json:"requestId,omitempty" db:"-"`
	// PosterKey and PlaybackKey are a video's poster image and smaller 720p
	// copy in the private bucket, once the media service has made them;
	// DurationSec its measured length.
	PosterKey   string     `json:"posterKey,omitempty" db:"-"`
	PlaybackKey string     `json:"playbackKey,omitempty" db:"-"`
	DurationSec int        `json:"durationSec,omitempty" db:"-"`
	CreatedAt   time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt   time.Time  `json:"updatedAt" db:"updated_at"`
	DeletedAt   *time.Time `json:"deletedAt,omitempty" db:"deleted_at"`
}

type Appeal struct {
	ID                     uuid.UUID    `json:"id" db:"id"`
	DisputeID              uuid.UUID    `json:"disputeId" db:"dispute_id"`
	AppellantID            uuid.UUID    `json:"appellantId" db:"appellant_id"`
	Reason                 string       `json:"reason" db:"reason"`
	Status                 AppealStatus `json:"status" db:"status"`
	ArbitratorID           *uuid.UUID   `json:"arbitratorId,omitempty" db:"arbitrator_id"`
	ArbitratorVerdictNotes string       `json:"arbitratorVerdictNotes,omitempty" db:"arbitrator_verdict_notes"`
	DecidedAt              *time.Time   `json:"decidedAt,omitempty" db:"decided_at"`
	// SelfDecided: decided by the same person who ruled, because no other
	// active admin or senior mediator could.
	SelfDecided bool `json:"selfDecided,omitempty" db:"-"`
	// Party is "buyer" or "seller"; PhotoKeys are new evidence with the
	// appeal; DecideBy is when staff should answer by.
	Party     string     `json:"party,omitempty" db:"-"`
	PhotoKeys []string   `json:"photoKeys,omitempty" db:"-"`
	DecideBy  *time.Time `json:"decideBy,omitempty" db:"-"`
	// When overturned: the ruling that replaced the original one.
	NewOutcome      *MediationOutcome `json:"newOutcome,omitempty" db:"-"`
	NewRefundAmount float64           `json:"newRefundAmount,omitempty" db:"-"`
	CreatedAt       time.Time         `json:"createdAt" db:"created_at"`
	UpdatedAt       time.Time         `json:"updatedAt" db:"updated_at"`
	DeletedAt       *time.Time        `json:"deletedAt,omitempty" db:"deleted_at"`
}

type Notification struct {
	ID           uuid.UUID           `json:"id" db:"id"`
	UserID       uuid.UUID           `json:"userId" db:"user_id"`
	Channel      NotificationChannel `json:"channel" db:"channel"`
	TriggerEvent string              `json:"triggerEvent" db:"trigger_event"`
	Title        string              `json:"title" db:"title"`
	Message      string              `json:"message" db:"message"`
	Data         []byte              `json:"data,omitempty" db:"data"`
	IsRead       bool                `json:"isRead" db:"is_read"`
	CreatedAt    time.Time           `json:"createdAt" db:"created_at"`
	UpdatedAt    time.Time           `json:"updatedAt" db:"updated_at"`
	DeletedAt    *time.Time          `json:"deletedAt,omitempty" db:"deleted_at"`
}

type Report struct {
	ID         uuid.UUID        `json:"id" db:"id"`
	ReportedBy uuid.UUID        `json:"reportedBy" db:"reported_by"`
	TargetType ReportTargetType `json:"targetType" db:"target_type"`
	TargetID   uuid.UUID        `json:"targetId" db:"target_id"`
	// TargetUserID is the reported account: the user, or a listing's seller.
	TargetUserID uuid.UUID      `json:"targetUserId,omitempty" db:"target_user_id"`
	Category     ReportCategory `json:"category,omitempty" db:"category"`
	// Reason is what the reporter wrote.
	Reason          string        `json:"reason" db:"reason"`
	Status          ReportStatus  `json:"status" db:"status"`
	Outcome         ReportOutcome `json:"outcome,omitempty" db:"outcome"`
	ReviewedBy      *uuid.UUID    `json:"reviewedBy,omitempty" db:"reviewed_by"`
	ReviewedAt      *time.Time    `json:"reviewedAt,omitempty" db:"reviewed_at"`
	ResolutionNotes string        `json:"resolutionNotes,omitempty" db:"resolution_notes"`
	CreatedAt       time.Time     `json:"createdAt" db:"created_at"`
	UpdatedAt       time.Time     `json:"updatedAt" db:"updated_at"`
	DeletedAt       *time.Time    `json:"deletedAt,omitempty" db:"deleted_at"`
}

type Payout struct {
	ID                  uuid.UUID    `json:"id" db:"id"`
	SellerID            uuid.UUID    `json:"sellerId" db:"seller_id"`
	Amount              float64      `json:"amount" db:"amount"`
	Currency            string       `json:"currency" db:"currency"`
	PaymentMethodID     *uuid.UUID   `json:"paymentMethodId,omitempty" db:"payment_method_id"`
	Status              PayoutStatus `json:"status" db:"status"`
	Reference           string       `json:"reference" db:"reference"`
	GatewayTransferCode string       `json:"gatewayTransferCode,omitempty" db:"gateway_transfer_code"`
	// OrderID is the order this pays the seller for.
	OrderID *uuid.UUID `json:"orderId,omitempty" db:"order_id"`
	// Account is the bank account it went (or goes) to, e.g. "GTBank •••• 4821".
	Account string `json:"account,omitempty" db:"account"`
	// FailureReason says why it's held or failed, in words the seller can act on.
	FailureReason string     `json:"failureReason,omitempty" db:"failure_reason"`
	Attempts      int        `json:"attempts" db:"attempts"`
	PaidAt        *time.Time `json:"paidAt,omitempty" db:"paid_at"`
	RetriedBy     *uuid.UUID `json:"retriedBy,omitempty" db:"retried_by"` // the admin who last sent it again
	RetriedAt     *time.Time `json:"retriedAt,omitempty" db:"retried_at"`
	// RecipientCode is the Paystack transfer recipient of the last attempt.
	RecipientCode string `json:"-" db:"recipient_code"`
	// Kind is "" for a sale payout to a seller, or "return_cost" for paying
	// a buyer back the return delivery cost a seller owed (SellerID is then
	// the buyer being paid, and ReturnCostID says which cost).
	Kind         PayoutKind `json:"kind,omitempty" db:"kind"`
	ReturnCostID *uuid.UUID `json:"returnCostId,omitempty" db:"return_cost_id"`
	// Gross is the sale amount before Deductions; Amount is what's sent.
	// Both are set only when something was deducted.
	Gross      float64           `json:"gross,omitempty" db:"gross"`
	Deductions []PayoutDeduction `json:"deductions,omitempty" db:"-"`
	CreatedAt  time.Time         `json:"createdAt" db:"created_at"`
	UpdatedAt  time.Time         `json:"updatedAt" db:"updated_at"`
	DeletedAt  *time.Time        `json:"deletedAt,omitempty" db:"deleted_at"`
}

type PayoutKind string

const (
	PayoutKindSale       PayoutKind = ""
	PayoutKindReturnCost PayoutKind = "return_cost"
)

// PayoutDeduction is part of a seller's payout kept back to cover a return
// delivery cost they owe a buyer.
type PayoutDeduction struct {
	ReturnCostID uuid.UUID `json:"returnCostId"`
	Amount       float64   `json:"amount"`
	// CourierRechargeID is set (ReturnCostID is then the zero ID) when the
	// money kept back is a courier cost Scrowpoint paid on an at-fault
	// refund (CourierRecharge); OrderID is that order.
	CourierRechargeID *uuid.UUID `json:"courierRechargeId,omitempty"`
	OrderID           *uuid.UUID `json:"orderId,omitempty"`
}

// ReturnCostStatus is where a return delivery cost claim is.
type ReturnCostStatus string

const (
	// ReturnCostClaimed: the buyer sent the receipt; staff haven't decided.
	ReturnCostClaimed ReturnCostStatus = "claimed"
	// ReturnCostOwed: approved; taken from the seller's next payouts.
	ReturnCostOwed ReturnCostStatus = "owed"
	// ReturnCostCollected: all of it was taken from the seller's payouts;
	// the buyer's transfer is on its way (RepayPayoutID).
	ReturnCostCollected ReturnCostStatus = "collected"
	// ReturnCostRepaid: the buyer has been sent it.
	ReturnCostRepaid ReturnCostStatus = "repaid"
	// ReturnCostDeclined: staff turned the claim down (the seller wasn't at
	// fault, or the receipt didn't hold up).
	ReturnCostDeclined ReturnCostStatus = "declined"
	// ReturnCostWaived: an admin closed it before anything was collected,
	// e.g. settled outside Scrowpoint.
	ReturnCostWaived ReturnCostStatus = "waived"
)

// ReturnCost is what a buyer paid to send a device back when the seller was
// at fault. The seller owes it: it is taken from their next payouts, then
// sent to the buyer's bank account.
type ReturnCost struct {
	ID        uuid.UUID `json:"id" db:"id"`
	DisputeID uuid.UUID `json:"disputeId" db:"dispute_id"`
	OrderID   uuid.UUID `json:"orderId" db:"order_id"`
	BuyerID   uuid.UUID `json:"buyerId" db:"buyer_id"`
	SellerID  uuid.UUID `json:"sellerId" db:"seller_id"`
	Currency  string    `json:"currency" db:"currency"`
	// ClaimedAmount is what the buyer says they paid; ReceiptKeys are their
	// photos of the courier or park receipt.
	ClaimedAmount float64          `json:"claimedAmount" db:"claimed_amount"`
	ReceiptKeys   []string         `json:"receiptKeys,omitempty" db:"-"`
	BuyerNote     string           `json:"buyerNote,omitempty" db:"buyer_note"`
	Status        ReturnCostStatus `json:"status" db:"status"`
	// Amount is what staff approved; Collected how much of it has been
	// taken from the seller's payouts so far.
	Amount        float64    `json:"amount,omitempty" db:"amount"`
	Collected     float64    `json:"collected,omitempty" db:"collected"`
	DecidedBy     *uuid.UUID `json:"decidedBy,omitempty" db:"decided_by"`
	DecidedAt     *time.Time `json:"decidedAt,omitempty" db:"decided_at"`
	DecisionNotes string     `json:"decisionNotes,omitempty" db:"decision_notes"`
	CollectedAt   *time.Time `json:"collectedAt,omitempty" db:"collected_at"`
	RepayPayoutID *uuid.UUID `json:"repayPayoutId,omitempty" db:"repay_payout_id"`
	RepaidAt      *time.Time `json:"repaidAt,omitempty" db:"repaid_at"`
	CreatedAt     time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt     time.Time  `json:"updatedAt" db:"updated_at"`
}

type WaitlistEntry struct {
	ID               uuid.UUID `json:"id" db:"id"`
	FullName         string    `json:"fullName" db:"full_name"`
	Email            string    `json:"email" db:"email"`
	Phone            string    `json:"phone" db:"phone"`
	Role             string    `json:"role" db:"role"`
	City             string    `json:"city" db:"city"`
	FavoriteGadgets  []string  `json:"favoriteGadgets" db:"-"`
	MonthlyVolume    string    `json:"monthlyVolume" db:"monthly_volume"`
	ReferralCode     string    `json:"referralCode" db:"referral_code"`
	ReferredBy       string    `json:"referredBy,omitempty" db:"referred_by"`
	ReferralCount    int       `json:"referralCount" db:"referral_count"`
	QueuePosition    int       `json:"queuePosition" db:"queue_position"`
	PriorityUnlocked bool      `json:"priorityUnlocked" db:"priority_unlocked"`
	// InvitedAt is when an admin sent this person the founding-group invite.
	InvitedAt *time.Time `json:"invitedAt,omitempty" db:"invited_at"`
	// ClaimedAt and AccountID record the account that used the invite.
	ClaimedAt *time.Time `json:"claimedAt,omitempty" db:"claimed_at"`
	AccountID *uuid.UUID `json:"accountId,omitempty" db:"account_id"`
	CreatedAt time.Time  `json:"createdAt" db:"created_at"`
	UpdatedAt time.Time  `json:"updatedAt" db:"updated_at"`
}

type OrderChatMessage struct {
	ID         uuid.UUID `json:"id" db:"id"`
	OrderID    string    `json:"orderId" db:"order_id"`
	SenderID   string    `json:"senderId,omitempty" db:"sender_id"`
	SenderRole string    `json:"sender" db:"sender_role"`
	SenderName string    `json:"senderName" db:"sender_name"`
	Text       string    `json:"text" db:"message_text"`
	// AttachmentKey is a chat photo in private storage ("chat_photo/<sender>/<id>.jpg").
	// The API swaps it for a short-lived AttachmentURL when the chat is read.
	AttachmentKey string `json:"attachmentKey,omitempty" db:"attachment_key"`
	// AttachmentURL is a 5-minute link to AttachmentKey in API responses.
	// Messages saved before keys were used may hold a stored URL; it is only
	// shown when it points at Scrowpoint's own storage.
	AttachmentURL        string    `json:"attachmentUrl,omitempty" db:"attachment_url"`
	AttachmentCaption    string    `json:"attachmentCaption,omitempty" db:"attachment_caption"`
	Sanitized            bool      `json:"sanitized" db:"sanitized"`
	SanitizedReason      string    `json:"sanitizedReason,omitempty" db:"sanitized_reason"`
	IsMilestone          bool      `json:"isMilestone" db:"is_milestone"`
	MilestoneType        string    `json:"milestoneType,omitempty" db:"milestone_type"`
	MilestoneTitle       string    `json:"milestoneTitle,omitempty" db:"milestone_title"`
	MilestoneDescription string    `json:"milestoneDescription,omitempty" db:"milestone_description"`
	MilestoneNextStep    string    `json:"milestoneNextStepHint,omitempty" db:"milestone_next_step"`
	Timestamp            string    `json:"timestamp" db:"-"`
	CreatedAt            time.Time `json:"createdAt" db:"created_at"`
}

type SupportTicket struct {
	ID           uuid.UUID `json:"id" db:"id"`
	TicketNumber string    `json:"ticketNumber" db:"ticket_number"`
	SessionID    string    `json:"sessionId" db:"session_id"`
	UserID       string    `json:"userId,omitempty" db:"user_id"`
	UserEmail    string    `json:"userEmail,omitempty" db:"user_email"`
	UserName     string    `json:"userName,omitempty" db:"user_name"`
	OrderID      string    `json:"orderId,omitempty" db:"order_id"`
	Category     string    `json:"category" db:"category"`
	Status       string    `json:"status" db:"status"`
	// SignedIn is true when the customer's identity came from their session
	// rather than from what they typed.
	SignedIn bool `json:"signedIn" db:"signed_in"`
	// WaitingSince is when the customer's oldest unanswered message arrived.
	WaitingSince *time.Time `json:"waitingSince,omitempty" db:"waiting_since"`
	ClosedAt     *time.Time `json:"closedAt,omitempty" db:"closed_at"`
	// ClosedBy is "customer" when the customer ended the chat, "staff" when
	// the support team closed it.
	ClosedBy  string    `json:"closedBy,omitempty" db:"closed_by"`
	CreatedAt time.Time `json:"createdAt" db:"created_at"`
	UpdatedAt time.Time `json:"updatedAt" db:"updated_at"`
	// AssignedTo is the staff member answering this ticket (their user id).
	// Only they can reply until someone takes it over. Staff only.
	AssignedTo   string     `json:"assignedTo,omitempty" db:"assigned_to"`
	AssignedName string     `json:"assignedName,omitempty" db:"assigned_name"`
	AssignedAt   *time.Time `json:"assignedAt,omitempty" db:"assigned_at"`
	// Rating is the customer's 1–5 score after the chat ended; it counts
	// towards RatedStaffID (the assigned agent, or the last one who replied).
	Rating         int        `json:"rating,omitempty" db:"rating"`
	RatingComment  string     `json:"ratingComment,omitempty" db:"rating_comment"`
	RatedAt        *time.Time `json:"ratedAt,omitempty" db:"rated_at"`
	RatedStaffID   string     `json:"ratedStaffId,omitempty" db:"rated_staff_id"`
	RatedStaffName string     `json:"ratedStaffName,omitempty" db:"rated_staff_name"`
	// Activity records what staff did on the ticket (staff only; never sent
	// to the customer).
	Activity []SupportTicketEvent `json:"activity,omitempty" db:"-"`
}

// SupportTicketEvent is one staff action on a support ticket.
type SupportTicketEvent struct {
	At        time.Time `json:"at"`
	StaffID   string    `json:"staffId"`
	StaffName string    `json:"staffName"`
	// Action is replied, closed or reopened.
	Action string `json:"action"`
}

type SupportMessage struct {
	ID         uuid.UUID `json:"id" db:"id"`
	TicketID   string    `json:"ticketId,omitempty" db:"ticket_id"`
	SessionID  string    `json:"sessionId" db:"session_id"`
	Sender     string    `json:"sender" db:"sender"`
	SenderName string    `json:"senderName" db:"sender_name"`
	// StaffUserID records which staff member wrote a reply. It is removed from
	// what customers see.
	StaffUserID string    `json:"staffUserId,omitempty" db:"staff_user_id"`
	Text        string    `json:"text" db:"message_text"`
	Time        string    `json:"time" db:"-"`
	CreatedAt   time.Time `json:"createdAt" db:"created_at"`
}

type EscrowQuote struct {
	ItemPrice float64 `json:"itemPrice"`
	// DeliveryFee is paid at checkout and held in escrow (0 when paid on
	// collection or in person). The escrow fee is on the item price only.
	DeliveryFee       float64           `json:"deliveryFee"`
	DeliveryFeeMode   DeliveryFeeMode   `json:"deliveryFeeMode,omitempty"`
	FulfillmentMethod FulfillmentMethod `json:"fulfillmentMethod,omitempty"`
	FeeTierRate       float64           `json:"feeTierRate"`
	// PlatformFee is what the buyer pays after any discount and credit.
	PlatformFee float64 `json:"platformFee"`
	GatewayFee  float64 `json:"gatewayFee"`
	TotalDue    float64 `json:"totalDue"`
	Currency    string  `json:"currency"`
	// Rewards for this buyer (zero when none): the fee before them, the
	// founding or friend discount, and fee credit applied.
	FeeBeforeDiscount float64 `json:"feeBeforeDiscount"`
	Discount          float64 `json:"discount,omitempty"`
	DiscountKind      string  `json:"discountKind,omitempty"`
	CreditUsed        float64 `json:"creditUsed,omitempty"`
}

// RoundToKobo rounds a naira amount to 2 decimal places.
func RoundToKobo(v float64) float64 { return roundToCent(v) }

func CalculateEscrowQuote(price float64, currency string) (EscrowQuote, error) {
	if price <= 0 {
		return EscrowQuote{}, errors.New("price must be greater than zero")
	}

	if currency == "" {
		currency = "NGN"
	}

	var feeRate float64
	switch {
	case price <= 150000:
		feeRate = 0.050 // 5.0%
	case price <= 750000:
		feeRate = 0.025 // 2.5% standard
	default:
		feeRate = 0.015 // 1.5% high volume
	}

	platformFee := roundToCent(price * feeRate)

	return WithPaymentFee(EscrowQuote{
		ItemPrice:         price,
		FeeTierRate:       feeRate,
		PlatformFee:       platformFee,
		FeeBeforeDiscount: platformFee,
		Currency:          currency,
	}), nil
}

// Paystack's fee for a local Nigerian payment: 1.5% + ₦100, with the ₦100
// waived under ₦2,500, capped at ₦2,000. Scrowpoint bears it in Paystack (fees
// aren't passed to the customer there) and shows it to the buyer as its own
// line, so the total on our checkout is exactly what Paystack charges.
const (
	paystackFeeRate     = 0.015
	paystackFlatFee     = 100.0
	paystackFlatWaiver  = 2500.0
	paystackFeeCap      = 2000.0
	paystackCurrencyNGN = "NGN"
)

// PaystackFee is the payment processing fee to add to an amount so that what
// is left after Paystack takes its fee from the whole charge is the amount:
// the fee is charged on the fee too. Rounded up to the naira. Only naira
// payments go through Paystack checkout; other currencies get 0.
func PaystackFee(amount float64, currency string) float64 {
	if amount <= 0 || !strings.EqualFold(currency, paystackCurrencyNGN) {
		return 0
	}
	charge := amount / (1 - paystackFeeRate)
	if charge >= paystackFlatWaiver {
		charge = (amount + paystackFlatFee) / (1 - paystackFeeRate)
	}
	fee := math.Ceil(charge - amount - 1e-9)
	if fee > paystackFeeCap {
		fee = paystackFeeCap
	}
	return fee
}

// WithPaymentFee sets a quote's payment processing fee (GatewayFee) for its
// item price and escrow fee, and its total.
func WithPaymentFee(q EscrowQuote) EscrowQuote {
	q.GatewayFee = PaystackFee(roundToCent(q.ItemPrice+q.DeliveryFee+q.PlatformFee), q.Currency)
	q.TotalDue = roundToCent(q.ItemPrice + q.DeliveryFee + q.PlatformFee + q.GatewayFee)
	return q
}

func GenerateSKU(category, brand, model, storage string, condition DeviceCondition) string {
	cleanCategory := strings.ToUpper(strings.TrimSpace(category))
	cleanBrand := strings.ToUpper(strings.TrimSpace(brand))
	cleanModel := strings.ToUpper(strings.TrimSpace(model))
	cleanStorage := strings.ToUpper(strings.TrimSpace(storage))
	cleanGrade := strings.ToUpper(strings.TrimSpace(string(condition)))

	switch cleanCategory {
	case "SMARTPHONE", "PHONE":
		cleanCategory = "PHN"
	case "LAPTOP", "COMPUTER":
		cleanCategory = "LPT"
	case "TABLET", "IPAD":
		cleanCategory = "TAB"
	}

	cleanModel = strings.ReplaceAll(cleanModel, " ", "")

	return fmt.Sprintf("%s-%s-%s-%s-%s", cleanCategory, cleanBrand, cleanModel, cleanStorage, cleanGrade)
}

func ValidateStateTransition(current EscrowState, next EscrowState) error {
	validNextStates, exists := validTransitions[current]
	if !exists {
		return fmt.Errorf("unknown current state: %s", current)
	}

	for _, state := range validNextStates {
		if state == next {
			return nil
		}
	}

	return fmt.Errorf("illegal escrow state transition: %s -> %s", current, next)
}

var validTransitions = map[EscrowState][]EscrowState{
	EscrowStateCreated: {
		EscrowStatePendingPayment,
		EscrowStateFundsHeld,
		EscrowStateCancelled,
	},
	EscrowStatePendingPayment: {
		EscrowStateFundsHeld,
		EscrowStateCancelled,
	},
	EscrowStateFundsHeld: {
		EscrowStateInTransit,
		EscrowStateDisputed,
		EscrowStateRefunded,
		EscrowStateCancelPending,
	},
	// A ship-deadline cancel: refunded after 24 hours, or back on its way
	// when the seller proves it was sent before the cancel (or the buyer got
	// it and keeps the order).
	EscrowStateCancelPending: {
		EscrowStateRefunded,
		EscrowStateInTransit,
	},
	EscrowStateInTransit: {
		EscrowStateInspectionPeriod,
		EscrowStateDisputed,
	},
	EscrowStateInspectionPeriod: {
		EscrowStateCompleted,
		EscrowStateDisputed,
	},
	EscrowStateDisputed: {
		EscrowStateRefunded,
		EscrowStateReleasedManual,
	},
	EscrowStateCompleted:      {},
	EscrowStateRefunded:       {},
	EscrowStateReleasedManual: {},
	EscrowStateCancelled:      {},
}

func roundToCent(val float64) float64 {
	return math.Round(val*100) / 100
}
