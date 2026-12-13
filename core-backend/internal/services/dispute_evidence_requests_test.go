package services

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func videoKey(owner uuid.UUID) string {
	return DisputeEvidenceFolder + "/" + owner.String() + "/" + uuid.NewString() + ".mp4"
}

func (f *returnFixture) addPhoto(d *db.Dispute, by uuid.UUID) error {
	_, err := f.disputes.SubmitEvidence(f.ctx, d.ID, by, SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: testProofKey(by)})
	return err
}

func (f *returnFixture) addVideo(d *db.Dispute, by uuid.UUID) error {
	_, err := f.disputes.SubmitEvidence(f.ctx, d.ID, by, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: videoKey(by)})
	return err
}

func TestEvidenceIsCappedPerPartyAcrossSubmissions(t *testing.T) {
	f := newReturnFixture(t)
	d := f.openOnly(t, "not_as_described")

	// Photos: the cap counts every submission, and proof-of-delivery photos too.
	for i := 0; i < MaxEvidencePhotos-1; i++ {
		if err := f.addPhoto(d, f.buyer.ID); err != nil {
			t.Fatalf("photo %d: %v", i+1, err)
		}
	}
	if _, err := f.disputes.SubmitEvidence(f.ctx, d.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeTracking, MediaURL: testProofKey(f.buyer.ID)}); err != nil {
		t.Fatalf("last photo slot: %v", err)
	}
	err := f.addPhoto(d, f.buyer.ID)
	if !errors.Is(err, ErrEvidenceLimit) || !strings.Contains(err.Error(), "12 photos") {
		t.Fatalf("photo over the cap: %v, want ErrEvidenceLimit naming the limit", err)
	}

	// Videos have their own count.
	for i := 0; i < MaxEvidenceVideos; i++ {
		if err := f.addVideo(d, f.buyer.ID); err != nil {
			t.Fatalf("video %d: %v", i+1, err)
		}
	}
	if err := f.addVideo(d, f.buyer.ID); !errors.Is(err, ErrEvidenceLimit) || !strings.Contains(err.Error(), "4 videos") {
		t.Fatalf("video over the cap: %v", err)
	}

	// The other side's allowance is their own.
	if err := f.addPhoto(d, f.seller.ID); err != nil {
		t.Fatalf("the seller was held to the buyer's count: %v", err)
	}
	f.disputes.Mu.RLock()
	buyerLeft, sellerLeft := f.disputes.evidenceLeftLocked(d.ID, f.buyer.ID, nil), f.disputes.evidenceLeftLocked(d.ID, f.seller.ID, nil)
	f.disputes.Mu.RUnlock()
	if buyerLeft != (EvidenceLeft{}) || sellerLeft.Photos != MaxEvidencePhotos-1 || sellerLeft.Videos != MaxEvidenceVideos {
		t.Fatalf("left: buyer %+v seller %+v", buyerLeft, sellerLeft)
	}
}

func TestMediatorAsksOneSideForMore(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	mediator := f.staff(t, "ask-m1@example.com", db.RoleMediator, 0)
	other := f.staff(t, "ask-m2@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "ask-s1@example.com", db.RoleSeniorMediator, 0)
	support := f.staff(t, "ask-su@example.com", db.RoleSupport, 0)
	d := f.inMediation(t, mediator.ID)
	ask := EvidenceRequestInput{Party: "buyer", Request: "A screenshot of Settings > Battery > Battery Health"}

	// Only staff handling the case: not another mediator, support, or a party.
	for name, who := range map[string]struct {
		id   uuid.UUID
		role db.UserRole
	}{
		"another mediator": {other.ID, db.RoleMediator},
		"support":          {support.ID, db.RoleSupport},
		"the buyer":        {f.buyer.ID, db.RoleBuyer},
		"the seller":       {f.seller.ID, db.RoleSeller},
	} {
		if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, who.id, who.role, ask); !errors.Is(err, ErrDisputeForbidden) {
			t.Fatalf("%s: err = %v, want forbidden", name, err)
		}
	}
	if n := len(eventsOfKind(events(), EventDisputeEvidenceRequested)); n != 0 {
		t.Fatalf("%d events for refused requests", n)
	}

	// Wording is checked.
	for _, bad := range []EvidenceRequestInput{
		{Party: "buyer", Request: "  "},
		{Party: "buyer", Request: strings.Repeat("x", MaxEvidenceRequestLength+1)},
		{Party: "mediator", Request: ask.Request},
	} {
		if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, bad); err == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}

	req, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, ask)
	if err != nil {
		t.Fatal(err)
	}
	if req.State != EvidenceRequestOpen || req.Party != partyBuyer || req.RequestedBy != mediator.ID {
		t.Fatalf("request = %+v", req)
	}
	if got := req.DueAt.Sub(req.CreatedAt); got != EvidenceRequestWindow {
		t.Fatalf("deadline is %v after the request, want 24h", got)
	}

	// The buyer, and only the buyer, is told.
	got := eventsOfKind(events(), EventDisputeEvidenceRequested)
	if len(got) != 1 || got[0].UserID != f.buyer.ID || got[0].Text != ask.Request || got[0].ExpiresAt == nil || !got[0].ExpiresAt.Equal(req.DueAt) {
		t.Fatalf("events = %+v, want one to the buyer with the text and deadline", got)
	}

	// One open request per side; the other side can be asked at the same time.
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, ask); !errors.Is(err, ErrEvidenceRequestOpen) {
		t.Fatalf("second request to the buyer: %v", err)
	}
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, EvidenceRequestInput{Party: "seller", Request: "Photo of the sealed box"}); err != nil {
		t.Fatalf("request to the seller: %v", err)
	}
	if n := len(eventsOfKind(events(), EventDisputeEvidenceRequested)); n != 2 {
		t.Fatalf("events = %d, want 2", n)
	}

	// The timeline notes it.
	timeline, _ := f.disputes.GetTimeline(f.ctx, d.ID)
	found := false
	for _, item := range timeline {
		found = found || item.Action == "EVIDENCE_REQUESTED"
	}
	if !found {
		t.Fatalf("timeline has no request note: %+v", timeline)
	}
}

func TestRequestsOnlyWhileWithAMediator(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "ask-m3@example.com", db.RoleMediator, 0)
	ask := EvidenceRequestInput{Party: "seller", Request: "A photo of the charger"}

	// The seller is still answering: the case isn't with a mediator.
	d := f.disputed(t)
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, mediator.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, ask); !errors.Is(err, ErrEvidenceRequestClosed) {
		t.Fatalf("while with the seller: %v", err)
	}

	// Once ruled, no more asking.
	f.disputes.Mu.Lock()
	d.Status = db.DisputeStatusAdminMediation
	outcome := db.MediationOutcomeReleaseToSeller
	d.MediationOutcome = &outcome
	f.disputes.Mu.Unlock()
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, ask); !errors.Is(err, ErrEvidenceRequestClosed) {
		t.Fatalf("after a ruling: %v", err)
	}
}

func TestOnlyTheAskedSideCanAnswerAfterTheWindowClosed(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "ask-m4@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, mediator.ID)

	// With the case at a mediator, nobody can add evidence unasked.
	if err := f.addPhoto(d, f.buyer.ID); err == nil {
		t.Fatal("the buyer added evidence with no request open")
	}

	req, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "buyer", Request: "A photo of the IMEI label"})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.addPhoto(d, f.seller.ID); err == nil {
		t.Fatal("the seller answered a request made to the buyer")
	}
	if err := f.addPhoto(d, f.stranger.ID); err == nil {
		t.Fatal("a stranger added evidence")
	}
	// The buyer's key must still be the buyer's own.
	if _, err := f.disputes.SubmitEvidence(f.ctx, d.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: testProofKey(f.seller.ID)}); !errors.Is(err, ErrEvidenceNotOurs) {
		t.Fatalf("someone else's photo: %v", err)
	}

	// The buyer answers with a photo and a video; the request is marked done
	// and the case stays with the mediator.
	if err := f.addPhoto(d, f.buyer.ID); err != nil {
		t.Fatalf("buyer's photo: %v", err)
	}
	if err := f.addVideo(d, f.buyer.ID); err != nil {
		t.Fatalf("buyer's video after the first upload: %v", err)
	}
	c, err := f.disputes.Case(f.ctx, d.ID, mediator.ID, db.RoleMediator)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.EvidenceRequests) != 1 || c.EvidenceRequests[0].ID != req.ID || c.EvidenceRequests[0].State != EvidenceRequestFulfilled || c.EvidenceRequests[0].FulfilledAt == nil {
		t.Fatalf("case requests = %+v", c.EvidenceRequests)
	}
	if c.Status != db.DisputeStatusAdminMediation {
		t.Fatalf("status = %s", c.Status)
	}

	// The request's own allowance still holds (1 photo and 1 video are in).
	for i := 1; i < MaxRequestPhotos; i++ {
		if err := f.addPhoto(d, f.buyer.ID); err != nil {
			t.Fatalf("photo %d within the request allowance: %v", i+1, err)
		}
	}
	if err := f.addPhoto(d, f.buyer.ID); !errors.Is(err, ErrEvidenceLimit) {
		t.Fatalf("photo past the request allowance: %v", err)
	}

	// Answered, so the mediator may ask again.
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "buyer", Request: "The box it came in"}); err != nil {
		t.Fatalf("asking again after an answer: %v", err)
	}
}

func TestARequestClosesAfterItsDeadline(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "ask-m5@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, mediator.ID)
	req, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "seller", Request: "Photo of the sealed box"})
	if err != nil {
		t.Fatal(err)
	}

	// Before the deadline the sweep leaves it alone.
	if f.disputes.SweepDisputes(f.ctx, req.DueAt.Add(-time.Minute)) {
		t.Fatal("the sweep changed something before the deadline")
	}

	// Past the deadline, uploading is refused even before the sweep runs...
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[d.ID].EvidenceRequests[0].DueAt = time.Now().Add(-time.Minute)
	f.disputes.Mu.Unlock()
	if err := f.addPhoto(d, f.seller.ID); err == nil {
		t.Fatal("the seller added evidence after the deadline")
	}
	// ...and the sweep closes it, noting it once.
	if !f.disputes.SweepDisputes(f.ctx, time.Now()) {
		t.Fatal("the sweep didn't report closing the request")
	}
	if f.disputes.SweepDisputes(f.ctx, time.Now()) {
		t.Fatal("the sweep closed it twice")
	}
	c, err := f.disputes.Case(f.ctx, d.ID, mediator.ID, db.RoleMediator)
	if err != nil {
		t.Fatal(err)
	}
	r := c.EvidenceRequests[0]
	if r.State != EvidenceRequestLapsed || r.ClosedAt == nil || r.FulfilledAt != nil {
		t.Fatalf("request = %+v", r)
	}
	lapsed := 0
	for _, item := range c.Timeline {
		if item.Action == "EVIDENCE_REQUEST_LAPSED" {
			lapsed++
		}
	}
	if lapsed != 1 {
		t.Fatalf("lapsed notes = %d, want 1", lapsed)
	}
	// With nothing open, the mediator can ask again.
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "seller", Request: "Photo of the receipt"}); err != nil {
		t.Fatalf("asking again after it lapsed: %v", err)
	}
}

func TestRequestsSurviveSaveAndRestoreAndShowToTheAskedSideOnly(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "ask-m6@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, mediator.ID)
	if _, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "buyer", Request: "A photo of the IMEI label"}); err != nil {
		t.Fatal(err)
	}

	f.disputes.Mu.RLock()
	raw, err := json.Marshal(f.disputes.DisputesByID[d.ID])
	f.disputes.Mu.RUnlock()
	if err != nil {
		t.Fatal(err)
	}
	var restored db.Dispute
	if err := json.Unmarshal(raw, &restored); err != nil {
		t.Fatal(err)
	}
	if len(restored.EvidenceRequests) != 1 || restored.EvidenceRequests[0].Request != "A photo of the IMEI label" || restored.EvidenceRequests[0].Party != partyBuyer {
		t.Fatalf("restored requests = %+v", restored.EvidenceRequests)
	}
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[d.ID] = &restored
	f.disputes.Mu.Unlock()
	if err := f.addPhoto(d, f.buyer.ID); err != nil {
		t.Fatalf("the buyer can't answer after a restore: %v", err)
	}

	// The room: the buyer sees their request and what they have left; the seller
	// sees no request.
	buyerView, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if err != nil {
		t.Fatal(err)
	}
	bd := buyerView.Dispute
	if bd.EvidenceRequest == nil || bd.EvidenceRequest.Request != "A photo of the IMEI label" || bd.EvidenceLeft == nil || bd.EvidenceLeft.Photos != MaxRequestPhotos-1 {
		t.Fatalf("buyer's view = %+v / %+v", bd.EvidenceRequest, bd.EvidenceLeft)
	}
	sellerView, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.seller.ID, db.RoleSeller)
	if err != nil {
		t.Fatal(err)
	}
	if sellerView.Dispute.EvidenceRequest != nil {
		t.Fatalf("the seller sees the buyer's request: %+v", sellerView.Dispute.EvidenceRequest)
	}
	staffView, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, mediator.ID, db.RoleMediator)
	if err != nil {
		t.Fatal(err)
	}
	if staffView.Dispute.EvidenceRequest != nil || staffView.Dispute.EvidenceLeft != nil {
		t.Fatalf("staff view carries a party's request: %+v", staffView.Dispute)
	}
}

func TestCaseCarriesTheListingVideos(t *testing.T) {
	f := newReturnFixture(t)
	admin := f.staff(t, "vid-admin@example.com", db.RoleAdmin, 0)
	d := f.disputed(t)
	video := db.ListingMedia{ID: uuid.New(), MediaType: "video", MediaURL: "https://cdn.test/listing_video/s/v.mp4", PosterURL: "https://cdn.test/p.jpg", PlaybackURL: "https://cdn.test/v720.mp4", DurationSec: 41, SortOrder: 100}
	photo := db.ListingMedia{ID: uuid.New(), MediaType: "image", MediaURL: "https://cdn.test/a.jpg"}

	caseJSON := func() (*DisputeCase, string) {
		c, err := f.disputes.Case(f.ctx, d.ID, admin.ID, db.RoleAdmin)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(c)
		return c, string(raw)
	}

	// No video anywhere: an empty list, not null.
	c, raw := caseJSON()
	if len(c.ListingVideos) != 0 || !strings.Contains(raw, `"listingVideos":[]`) {
		t.Fatalf("no video: %s", raw)
	}

	// The snapshot has it.
	f.orders.Mu.Lock()
	f.orders.OrdersByID[f.order.ID].ListingSnapshot = db.NewListingSnapshot(&db.Listing{Brand: "Apple", Media: []db.ListingMedia{photo, video}}, time.Now())
	f.orders.Mu.Unlock()
	c, raw = caseJSON()
	if len(c.ListingVideos) != 1 || c.ListingVideos[0].URL != video.MediaURL || c.ListingVideos[0].PlaybackURL != video.PlaybackURL || c.ListingVideos[0].DurationSec != 41 {
		t.Fatalf("snapshot video: %s", raw)
	}
	if len(c.ListingSnapshot.Photos) != 1 {
		t.Fatalf("snapshot photos = %v", c.ListingSnapshot.Photos)
	}

	// An older snapshot has no videos: the live listing's is used.
	f.orders.Mu.Lock()
	snap := db.NewListingSnapshot(&db.Listing{Brand: "Apple", Media: []db.ListingMedia{photo}}, time.Now())
	f.orders.OrdersByID[f.order.ID].ListingSnapshot = snap
	f.orders.Mu.Unlock()
	f.orders.listingService.Mu.Lock()
	f.orders.listingService.MediaByListing[f.order.ListingID] = []*db.ListingMedia{&video}
	f.orders.listingService.Mu.Unlock()
	c, raw = caseJSON()
	if len(c.ListingVideos) != 1 || c.ListingVideos[0].URL != video.MediaURL {
		t.Fatalf("fallback to the live listing: %s", raw)
	}

	// A snapshot video made before its poster was ready takes it from the live one.
	bare := video
	bare.PosterURL, bare.PlaybackURL = "", ""
	f.orders.Mu.Lock()
	f.orders.OrdersByID[f.order.ID].ListingSnapshot = db.NewListingSnapshot(&db.Listing{Media: []db.ListingMedia{bare}}, time.Now())
	f.orders.Mu.Unlock()
	c, _ = caseJSON()
	if len(c.ListingVideos) != 1 || c.ListingVideos[0].PosterURL != video.PosterURL || c.ListingVideos[0].PlaybackURL != video.PlaybackURL {
		t.Fatalf("poster not filled in: %+v", c.ListingVideos)
	}
}

func TestRequestsHaveTheirOwnAllowance(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "ask-m7@example.com", db.RoleMediator, 0)
	d := f.disputed(t)
	// The seller fills the general cap before the case reaches a mediator.
	f.disputes.Mu.Lock()
	for i := 0; i < MaxEvidencePhotos; i++ {
		f.disputes.EvidenceByDsp[d.ID] = append(f.disputes.EvidenceByDsp[d.ID], db.DisputeEvidence{ID: uuid.New(), DisputeID: d.ID, SubmittedBy: f.seller.ID, EvidenceType: db.EvidenceTypePhoto})
	}
	for i := 0; i < MaxEvidenceVideos; i++ {
		f.disputes.EvidenceByDsp[d.ID] = append(f.disputes.EvidenceByDsp[d.ID], db.DisputeEvidence{ID: uuid.New(), DisputeID: d.ID, SubmittedBy: f.seller.ID, EvidenceType: db.EvidenceTypeVideo})
	}
	f.disputes.DisputesByID[d.ID].Status = db.DisputeStatusAdminMediation
	f.disputes.Mu.Unlock()
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, mediator.ID); err != nil {
		t.Fatal(err)
	}
	ask := func(text string) *EvidenceRequestView {
		r, err := f.disputes.RequestEvidence(f.ctx, d.ID, mediator.ID, db.RoleMediator, EvidenceRequestInput{Party: "seller", Request: text})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	answer := func() {
		for i := 0; i < MaxRequestPhotos; i++ {
			if err := f.addPhoto(d, f.seller.ID); err != nil {
				t.Fatalf("request photo %d: %v", i+1, err)
			}
		}
		for i := 0; i < MaxRequestVideos; i++ {
			if err := f.addVideo(d, f.seller.ID); err != nil {
				t.Fatalf("request video %d: %v", i+1, err)
			}
		}
		if err := f.addPhoto(d, f.seller.ID); !errors.Is(err, ErrEvidenceLimit) || !strings.Contains(err.Error(), "for this request") {
			t.Fatalf("photo past the request allowance: %v", err)
		}
		if err := f.addVideo(d, f.seller.ID); !errors.Is(err, ErrEvidenceLimit) {
			t.Fatalf("video past the request allowance: %v", err)
		}
	}

	first := ask("A photo of the sealed box")
	view, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.seller.ID, db.RoleSeller)
	if l := view.Dispute.EvidenceLeft; l == nil || l.Photos != MaxRequestPhotos || l.Videos != MaxRequestVideos {
		t.Fatalf("left during a request = %+v, want the request allowance", l)
	}
	answer()

	// A second request starts with a fresh allowance.
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[d.ID].EvidenceRequests[0].ClosedAt = &first.DueAt
	f.disputes.Mu.Unlock()
	ask("The receipt")
	answer()

	// With no request open, the general cap still blocks.
	f.disputes.Mu.Lock()
	for i := range f.disputes.DisputesByID[d.ID].EvidenceRequests {
		now := time.Now()
		f.disputes.DisputesByID[d.ID].EvidenceRequests[i].ClosedAt = &now
	}
	f.disputes.Mu.Unlock()
	if err := f.addPhoto(d, f.seller.ID); err == nil {
		t.Fatal("uploaded with no request open")
	}
	f.disputes.Mu.RLock()
	general := f.disputes.evidenceLeftLocked(d.ID, f.seller.ID, nil)
	f.disputes.Mu.RUnlock()
	if general != (EvidenceLeft{}) {
		t.Fatalf("general allowance = %+v, want none left", general)
	}
}
