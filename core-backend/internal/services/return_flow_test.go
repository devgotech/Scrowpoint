package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// testProofKey is a shipping-proof photo key as if owner had uploaded it.
func testProofKey(owner uuid.UUID) string {
	return ShippingProofFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
}

// testProof is shipping proof with one photo from seller.
func testProof(seller uuid.UUID, last4 string) ShipmentProof {
	return ShipmentProof{PackingPhotoKeys: []string{testProofKey(seller)}, IMEILast4: last4}
}

const testListingIMEI = "490154203237518"

type returnFixture struct {
	ctx      context.Context
	auth     *AuthService
	orders   *OrderService
	escrow   *EscrowService
	disputes *DisputeService
	buyer    *db.User
	seller   *db.User
	stranger *db.User
	order    *db.Order
}

// newReturnFixture is a paid order for a listing with a recorded IMEI.
func newReturnFixture(t *testing.T) *returnFixture {
	t.Helper()
	ctx := context.Background()
	auth := NewAuthService()
	signUp := func(email string) *db.User {
		user, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: "Return Test"})
		if err != nil {
			t.Fatalf("SignUp %s: %v", email, err)
		}
		return user
	}
	f := &returnFixture{ctx: ctx, auth: auth}
	f.buyer = signUp("return-buyer@example.com")
	f.seller = signUp("return-seller@example.com")
	f.stranger = signUp("return-stranger@example.com")

	listings := NewListingService(auth)
	listing := &db.Listing{
		ID: uuid.New(), SellerID: f.seller.ID, Status: db.ListingLive, Price: 300000, Currency: "NGN",
		Brand: "Apple", Model: "iPhone 13", IMEI: testListingIMEI, IMEILast4: "7518", IMEIVerified: true,
	}
	listings.ListingsByID[listing.ID] = listing
	f.orders = NewOrderService(listings, auth)
	order, err := f.orders.CreateOrder(ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	f.order = order
	f.escrow = NewEscrowService(f.orders, auth)
	if _, err := f.escrow.FundEscrow(ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, "ref-return"); err != nil {
		t.Fatalf("FundEscrow: %v", err)
	}
	f.disputes = NewDisputeService(f.orders, f.escrow, auth)
	return f
}

func (f *returnFixture) state(t *testing.T) db.EscrowState {
	t.Helper()
	order, err := f.orders.GetOrderByID(f.ctx, f.order.ID, uuid.Nil)
	if err != nil {
		t.Fatal(err)
	}
	return order.EscrowState
}

// ship sends the order with proof, then opens and finalizes a dispute.
func (f *returnFixture) disputed(t *testing.T) *db.Dispute {
	t.Helper()
	if _, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", testProof(f.seller.ID, "7518")); err != nil {
		t.Fatalf("ship: %v", err)
	}
	dispute, err := f.disputes.OpenDispute(f.ctx, f.buyer.ID, OpenDisputeInput{OrderID: f.order.ID, IssueType: "not_as_described"})
	if err != nil {
		t.Fatalf("OpenDispute: %v", err)
	}
	if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: "dispute_evidence/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"}); err != nil {
		t.Fatalf("SubmitEvidence: %v", err)
	}
	if _, err := f.disputes.FinalizeEvidenceSubmission(f.ctx, dispute.ID, f.buyer.ID); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	return dispute
}

// returning goes on to the seller accepting a return and the buyer sending it.
func (f *returnFixture) returning(t *testing.T) *db.Dispute {
	t.Helper()
	dispute := f.disputed(t)
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err != nil {
		t.Fatalf("Respond: %v", err)
	}
	f.giveAddress(t, dispute.ID)
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
		Carrier: "GIG", TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err != nil {
		t.Fatalf("MarkReturnShipped: %v", err)
	}
	return dispute
}

func TestValidProofKey(t *testing.T) {
	owner := uuid.New()
	good := testProofKey(owner)
	if !ValidProofKey(good, owner) || !IsProofKey(good) {
		t.Fatalf("own key %q refused", good)
	}
	for _, key := range []string{
		testProofKey(uuid.New()), // someone else's
		"dispute_evidence/" + owner.String() + "/" + uuid.NewString() + ".jpg",
		ShippingProofFolder + "/" + owner.String() + "/" + uuid.NewString() + ".png",
		ShippingProofFolder + "/" + owner.String() + "/../x.jpg",
		ShippingProofFolder + "/" + owner.String() + "/a/" + uuid.NewString() + ".jpg",
		"",
	} {
		if ValidProofKey(key, owner) {
			t.Errorf("ValidProofKey(%q) = true", key)
		}
	}
	if IsProofKey("shipping_proof/not-a-uuid/x.jpg") {
		t.Error("IsProofKey accepted a bad owner")
	}
}

func TestShippingNeedsPackingPhotoAndMatchingIMEI(t *testing.T) {
	f := newReturnFixture(t)
	ship := func(proof ShipmentProof) error {
		_, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", proof)
		return err
	}
	var proofErr *ShipmentProofError
	if err := ship(ShipmentProof{IMEILast4: "7518"}); !errors.As(err, &proofErr) {
		t.Fatalf("no photo: err = %v, want a proof error", err)
	}
	if err := ship(ShipmentProof{PackingPhotoKeys: []string{testProofKey(f.buyer.ID)}, IMEILast4: "7518"}); !errors.As(err, &proofErr) {
		t.Fatalf("someone else's photo: err = %v", err)
	}
	if err := ship(testProof(f.seller.ID, "1234")); !errors.As(err, &proofErr) || !strings.Contains(err.Error(), "7518") {
		t.Fatalf("wrong digits: err = %v", err)
	}
	if err := ship(testProof(f.seller.ID, "")); !errors.As(err, &proofErr) {
		t.Fatalf("missing digits: err = %v", err)
	}
	if got := f.state(t); got != db.EscrowStateFundsHeld {
		t.Fatalf("state after refused attempts = %s", got)
	}

	proof := testProof(f.seller.ID, "7518")
	proof.PackingPhotoKeys = append(proof.PackingPhotoKeys, proof.PackingPhotoKeys[0]) // a repeat is dropped
	order, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", proof)
	if err != nil {
		t.Fatalf("ship: %v", err)
	}
	if order.ShippedAt == nil || order.ShippedIMEILast4 != "7518" || len(order.PackingPhotoKeys) != 1 {
		t.Fatalf("shipped order proof = %v %q %v", order.ShippedAt, order.ShippedIMEILast4, order.PackingPhotoKeys)
	}
}

func TestShippingAListingWithoutIMEINeedsOnlyThePhoto(t *testing.T) {
	f := newReturnFixture(t)
	listing, _ := f.orders.listingService.lookup(f.order.ListingID)
	listing.IMEI, listing.IMEILast4 = "", ""
	if _, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", testProof(f.seller.ID, "")); err != nil {
		t.Fatalf("ship an older listing: %v", err)
	}
}

func TestDisputeStepsAreForTheRightParty(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	forbidden := func(name string, err error) {
		t.Helper()
		if !errors.Is(err, ErrNotDisputeParty) {
			t.Errorf("%s: err = %v, want ErrNotDisputeParty", name, err)
		}
	}

	_, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.stranger.ID, SubmitEvidenceInput{MediaURL: "x"})
	forbidden("stranger evidence", err)
	_, err = f.disputes.FinalizeEvidenceSubmission(f.ctx, dispute.ID, f.seller.ID)
	forbidden("seller finalizes", err)
	_, err = f.disputes.RespondToDispute(f.ctx, dispute.ID, f.buyer.ID, SellerResponseInput{Decision: DecisionAcceptFault})
	forbidden("buyer responds", err)
	_, err = f.disputes.RespondToDispute(f.ctx, dispute.ID, f.stranger.ID, SellerResponseInput{Decision: DecisionAcceptFault})
	forbidden("stranger responds", err)
	_, err = f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.stranger.ID, AppealInput{Reason: "x"})
	forbidden("stranger appeal", err)

	if f.disputes.CanViewDispute(dispute.ID, f.stranger.ID, db.RoleBuyer) {
		t.Error("a stranger can view the dispute")
	}
	if !f.disputes.CanViewDispute(dispute.ID, f.buyer.ID, db.RoleBuyer) || !f.disputes.CanViewDispute(dispute.ID, f.seller.ID, db.RoleSeller) {
		t.Error("the parties can't view the dispute")
	}
	if f.disputes.CanViewDispute(dispute.ID, f.stranger.ID, db.RoleMediator) {
		t.Error("an unassigned mediator can view the dispute")
	}
	if !f.disputes.CanViewDispute(dispute.ID, f.stranger.ID, db.RoleAdmin) {
		t.Error("an admin can't view the dispute")
	}

	// The seller can only respond once.
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionContest, Notes: "Fine when sent"}); err != nil {
		t.Fatalf("Respond: %v", err)
	}
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err == nil {
		t.Fatal("a second response was accepted")
	}
}

// The hole this closes: a buyer used to be able to "confirm" their own
// return and be refunded without sending anything back.
func TestBuyerCannotConfirmTheirOwnReturn(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err != nil {
		t.Fatal(err)
	}
	check := ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}

	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.buyer.ID, check); !errors.Is(err, ErrNotDisputeParty) {
		t.Fatalf("buyer check: err = %v", err)
	}
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.stranger.ID, check); !errors.Is(err, ErrNotDisputeParty) {
		t.Fatalf("stranger check: err = %v", err)
	}
	// Not even the seller can, before anything was sent back.
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, check); err == nil {
		t.Fatal("seller checked a return that was never sent")
	}
	// Only the buyer sends it.
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.seller.ID, ReturnShipmentInput{
		TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.seller.ID)},
	}); !errors.Is(err, ErrNotDisputeParty) {
		t.Fatalf("seller marks return shipped: err = %v", err)
	}
	if got := f.state(t); got != db.EscrowStateDisputed {
		t.Fatalf("order state = %s, want still disputed", got)
	}
}

func TestReturnNeedsAPhotoAndATrackingNumber(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
		TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err == nil {
		t.Fatal("a return was sent before the seller agreed to one")
	}
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{TrackingNumber: "RET-1"}); err == nil {
		t.Fatal("a return without a photo was accepted")
	}
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{PhotoKeys: []string{testProofKey(f.buyer.ID)}}); err == nil {
		t.Fatal("a return without tracking was accepted")
	}

	// After the deadline it's too late.
	f.disputes.Mu.Lock()
	past := time.Now().Add(-time.Minute)
	f.disputes.DisputesByID[dispute.ID].ReturnDeadline = &past
	f.disputes.Mu.Unlock()
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
		TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err == nil || !strings.Contains(err.Error(), "closed") {
		t.Fatalf("late return: err = %v", err)
	}
}

func TestMatchingReturnRefundsTheBuyer(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)

	got, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if err != nil || got.ReturnStage != db.ReturnStageShipped || got.ReturnTrackingNumber != "RET-1" || got.ReturnCarrier != "GIG" || len(got.ReturnPhotoKeys) != 1 {
		t.Fatalf("after sending: %+v, %v", got, err)
	}

	checked, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: "4901 5420 3237 518", ConditionOK: true})
	if err != nil {
		t.Fatalf("CheckReturn: %v", err)
	}
	if checked.ReturnStage != db.ReturnStageAccepted || checked.Status != db.DisputeStatusResolved ||
		checked.ReturnCheck == nil || !checked.ReturnCheck.IMEIMatches || checked.ReturnCheck.IMEIFoundLast4 != "7518" {
		t.Fatalf("checked dispute = %+v (check %+v)", checked, checked.ReturnCheck)
	}
	if got := f.state(t); got != db.EscrowStateRefunded {
		t.Fatalf("order state = %s, want refunded", got)
	}
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}); err == nil {
		t.Fatal("a return was checked twice")
	}
}

func TestSwappedDeviceHoldsTheRefundForAMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)
	swapped := ReturnCheckInput{IMEI: "356938035643809", ConditionOK: true}

	// Saying it doesn't match needs a reason and photos.
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, swapped); err == nil {
		t.Fatal("a mismatch without notes was accepted")
	}
	swapped.Notes = "This is a different phone"
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, swapped); err == nil {
		t.Fatal("a mismatch without photos was accepted")
	}
	swapped.PhotoKeys = []string{testProofKey(f.seller.ID)}
	checked, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, swapped)
	if err != nil {
		t.Fatalf("CheckReturn: %v", err)
	}
	if checked.ReturnStage != db.ReturnStageRejected || checked.Status != db.DisputeStatusAdminMediation ||
		checked.ReturnCheck.IMEIMatches || checked.ReturnCheck.IMEIFoundLast4 != "3809" || checked.ReturnCheck.SubCaseID != nil {
		t.Fatalf("checked dispute = %+v (check %+v)", checked, checked.ReturnCheck)
	}
	if n := len(f.disputes.DisputesByID); n != 1 {
		t.Fatalf("%d cases for one order, want 1", n)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	found := false
	for _, item := range timeline {
		found = found || strings.Contains(item.Description, "3809")
	}
	if !found {
		t.Fatalf("the mismatch isn't in the case history: %+v", timeline)
	}
	if got := f.state(t); got != db.EscrowStateDisputed {
		t.Fatalf("order state = %s, want still disputed", got)
	}
}

func TestSameDeviceDamagedAlsoGoesToAMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)
	checked, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{
		IMEI: testListingIMEI, ConditionOK: false, Notes: "Screen cracked in the return", PhotoKeys: []string{testProofKey(f.seller.ID)},
	})
	if err != nil {
		t.Fatalf("CheckReturn: %v", err)
	}
	if checked.ReturnStage != db.ReturnStageRejected || !checked.ReturnCheck.IMEIMatches || checked.ReturnCheck.ConditionOK {
		t.Fatalf("check = %+v", checked.ReturnCheck)
	}
	if got := f.state(t); got != db.EscrowStateDisputed {
		t.Fatalf("order state = %s", got)
	}
}

// A "same condition" check with a mistyped IMEI says the IMEI doesn't match,
// not "say what's wrong", and records nothing.
func TestReturnCheckTypoSaysIMEIDoesntMatch(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)

	_, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: "490154290323518", ConditionOK: true})
	if !errors.Is(err, ErrReturnIMEIMismatch) || !strings.Contains(err.Error(), "ends in 7518") {
		t.Fatalf("typo: err = %v", err)
	}
	got, _ := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if got.ReturnStage != db.ReturnStageShipped || got.ReturnCheck != nil {
		t.Fatalf("a refused check changed the dispute: %+v", got)
	}
}
