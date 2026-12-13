package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Evidence limits and the mediator's "ask for more". Each side can add a
// bounded amount of evidence to a dispute in total (across every upload and
// every request), and a mediator can ask one side for one named item at a
// time, which that side has EvidenceRequestWindow to answer.

const (
	// MaxEvidencePhotos is the most photos (including proof-of-delivery
	// photos) one side can have on a dispute: a seller's reply alone can
	// carry MaxProofPhotos photos and MaxProofPhotos proof-of-delivery photos.
	MaxEvidencePhotos = 2 * MaxProofPhotos
	// MaxEvidenceVideos is the most videos one side can have on a dispute:
	// MaxResponseVideos with a first submission and as many again later.
	MaxEvidenceVideos = 2 * MaxResponseVideos

	// MaxRequestPhotos and MaxRequestVideos are what one side can add to
	// answer one mediator request, counted apart from the general cap so a
	// side at the cap can still answer; a new request has a fresh allowance.
	MaxRequestPhotos = MaxProofPhotos
	MaxRequestVideos = MaxResponseVideos

	// EvidenceRequestWindow is how long the asked side has to answer.
	EvidenceRequestWindow = 24 * time.Hour
	// MinEvidenceRequestLength and MaxEvidenceRequestLength bound the
	// mediator's wording.
	MinEvidenceRequestLength = 5
	MaxEvidenceRequestLength = 300
)

// Errors for evidence limits and requests.
var (
	ErrEvidenceLimit         = errors.New("you've added the most evidence allowed on this dispute")
	ErrEvidenceRequestClosed = errors.New("you can only ask for more evidence while the case is with a mediator and not yet decided")
	ErrEvidenceRequestOpen   = errors.New("that side already has an open request; wait for their answer or for it to close")
)

// Evidence request states, as the case and the room show them.
const (
	EvidenceRequestOpen      = "open"      // waiting for the asked side
	EvidenceRequestFulfilled = "fulfilled" // the asked side added something
	EvidenceRequestLapsed    = "lapsed"    // the deadline passed with nothing added
)

// EvidenceRequestView is a request with its state, for JSON.
type EvidenceRequestView struct {
	db.EvidenceRequest
	State string `json:"state"`
}

func evidenceRequestState(r db.EvidenceRequest, now time.Time) string {
	switch {
	case r.FulfilledAt != nil:
		return EvidenceRequestFulfilled
	case r.ClosedAt != nil || !now.Before(r.DueAt):
		return EvidenceRequestLapsed
	}
	return EvidenceRequestOpen
}

func evidenceRequestViews(reqs []db.EvidenceRequest, now time.Time) []EvidenceRequestView {
	out := make([]EvidenceRequestView, 0, len(reqs))
	for _, r := range reqs {
		out = append(out, EvidenceRequestView{EvidenceRequest: r, State: evidenceRequestState(r, now)})
	}
	return out
}

// requestOpenLocked: the request is still waiting for an answer.
func requestOpenLocked(r db.EvidenceRequest, now time.Time) bool {
	return evidenceRequestState(r, now) == EvidenceRequestOpen
}

// withMediatorLocked: the case is with a mediator and not yet decided, the
// only time a request can be made or answered.
func withMediatorLocked(d *db.Dispute) bool {
	return d.Status == db.DisputeStatusAdminMediation && d.MediationOutcome == nil
}

// activeRequestLocked is the request that lets party add evidence now: one
// for that side whose deadline hasn't passed, answered or not, while the
// case is still with a mediator. Callers hold s.Mu.
func activeRequestLocked(d *db.Dispute, party string, now time.Time) *db.EvidenceRequest {
	if !withMediatorLocked(d) {
		return nil
	}
	for i := len(d.EvidenceRequests) - 1; i >= 0; i-- {
		r := &d.EvidenceRequests[i]
		if r.Party == party && r.ClosedAt == nil && now.Before(r.DueAt) {
			return r
		}
	}
	return nil
}

// EvidenceLeft is how many more photos and videos a side may add.
type EvidenceLeft struct {
	Photos int `json:"photos"`
	Videos int `json:"videos"`
}

// evidenceLeftLocked counts userID's evidence on a dispute against the
// limits that apply now: the allowance of request (when answering one), else
// the general cap, which ignores items added for requests. Callers hold s.Mu.
func (s *DisputeService) evidenceLeftLocked(disputeID, userID uuid.UUID, request *db.EvidenceRequest) EvidenceLeft {
	maxPhotos, maxVideos := MaxEvidencePhotos, MaxEvidenceVideos
	if request != nil {
		maxPhotos, maxVideos = MaxRequestPhotos, MaxRequestVideos
	}
	photos, videos := 0, 0
	for _, item := range s.EvidenceByDsp[disputeID] {
		if item.SubmittedBy != userID || item.DeletedAt != nil {
			continue
		}
		if (request == nil) != (item.RequestID == nil) || (request != nil && *item.RequestID != request.ID) {
			continue
		}
		if item.EvidenceType == db.EvidenceTypeVideo {
			videos++
		} else {
			photos++
		}
	}
	return EvidenceLeft{Photos: max(0, maxPhotos-photos), Videos: max(0, maxVideos-videos)}
}

// checkEvidenceLimitLocked refuses one more item of kind from userID once
// they have reached the limit for it. Callers hold s.Mu.
func (s *DisputeService) checkEvidenceLimitLocked(disputeID, userID uuid.UUID, kind db.EvidenceType, request *db.EvidenceRequest) error {
	left := s.evidenceLeftLocked(disputeID, userID, request)
	maxPhotos, maxVideos, what := MaxEvidencePhotos, MaxEvidenceVideos, ""
	if request != nil {
		maxPhotos, maxVideos, what = MaxRequestPhotos, MaxRequestVideos, " for this request"
	}
	if kind == db.EvidenceTypeVideo && left.Videos == 0 {
		return fmt.Errorf("%w: at most %d videos%s", ErrEvidenceLimit, maxVideos, what)
	}
	if kind != db.EvidenceTypeVideo && left.Photos == 0 {
		return fmt.Errorf("%w: at most %d photos%s", ErrEvidenceLimit, maxPhotos, what)
	}
	return nil
}

// EvidenceRequestInput is a mediator's request for more.
type EvidenceRequestInput struct {
	Party   string `json:"party"` // "buyer" or "seller"
	Request string `json:"request"`
}

// RequestEvidence lets a mediator (or a senior mediator or admin handling the
// case) ask one side for a named item. The side is emailed and sees a
// bell notice, and may add evidence until the deadline, even though the
// normal evidence window has closed. Only one request per side can be open at
// a time.
func (s *DisputeService) RequestEvidence(ctx context.Context, disputeID, staffID uuid.UUID, role db.UserRole, in EvidenceRequestInput) (*EvidenceRequestView, error) {
	party := strings.ToLower(strings.TrimSpace(in.Party))
	if party != partyBuyer && party != partySeller {
		return nil, errors.New("party must be buyer or seller")
	}
	text := strings.TrimSpace(in.Request)
	if n := len([]rune(text)); n < MinEvidenceRequestLength {
		return nil, errors.New("say what you need, for example: a photo of the IMEI label")
	} else if n > MaxEvidenceRequestLength {
		return nil, fmt.Errorf("keep the request under %d characters", MaxEvidenceRequestLength)
	}

	s.Mu.RLock()
	first, found := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if found {
		orderID = first.OrderID
	}
	s.Mu.RUnlock()
	if !found {
		return nil, ErrDisputeNotFound
	}
	if s.isOrderParty(ctx, orderID, staffID) {
		return nil, ErrDisputeForbidden
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok || d.DeletedAt != nil {
		return nil, ErrDisputeNotFound
	}
	if !canHandleLocked(d, staffID, role) {
		return nil, ErrDisputeForbidden
	}
	if !withMediatorLocked(d) {
		return nil, ErrEvidenceRequestClosed
	}
	now := time.Now()
	for _, r := range d.EvidenceRequests {
		if r.Party == party && requestOpenLocked(r, now) {
			return nil, ErrEvidenceRequestOpen
		}
	}

	req := db.EvidenceRequest{
		ID: uuid.New(), Party: party, Request: text, RequestedBy: staffID,
		CreatedAt: now, DueAt: now.Add(EvidenceRequestWindow),
	}
	d.EvidenceRequests = append(d.EvidenceRequests, req)
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, "admin", "EVIDENCE_REQUESTED",
		fmt.Sprintf("Mediator asked the %s for more evidence: %s. They have 24 hours.", party, text))
	s.emitDisputeEventExtraLocked(EventDisputeEvidenceRequested, d, party, func(ev *Event) {
		due := req.DueAt
		ev.ExpiresAt, ev.Text = &due, req.Request
	})
	return &EvidenceRequestView{EvidenceRequest: req, State: EvidenceRequestOpen}, nil
}

// markRequestAnsweredLocked records that the asked side added evidence.
func (s *DisputeService) markRequestAnsweredLocked(d *db.Dispute, req *db.EvidenceRequest, party string, now time.Time) {
	if req.FulfilledAt != nil {
		return
	}
	at := now
	req.FulfilledAt = &at
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, party, "EVIDENCE_REQUEST_FULFILLED",
		fmt.Sprintf("The %s answered the mediator's request for more evidence.", party))
}

// closeLapsedRequestsLocked closes every request whose deadline has passed:
// the asked side can no longer add evidence, and a request nobody answered is
// noted on the timeline. It reports whether anything changed. Callers hold
// s.Mu.
func (s *DisputeService) closeLapsedRequestsLocked(now time.Time) bool {
	changed := false
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil {
			continue
		}
		for i := range d.EvidenceRequests {
			r := &d.EvidenceRequests[i]
			if r.ClosedAt != nil || now.Before(r.DueAt) {
				continue
			}
			closed := now
			r.ClosedAt = &closed
			changed = true
			if r.FulfilledAt == nil && withMediatorLocked(d) {
				s.appendTimelineLocked(d.ID, "system", "EVIDENCE_REQUEST_LAPSED",
					fmt.Sprintf("The %s didn't answer the mediator's request in time. The mediator decides with the evidence there is.", r.Party))
			}
		}
	}
	return changed
}

// viewerEvidenceRequest is the request currently letting the viewer (a
// party) add evidence, for the escrow room; nil when there is none. Callers
// hold s.Mu.
func viewerEvidenceRequestLocked(d *db.Dispute, viewer string, now time.Time) *EvidenceRequestView {
	r := activeRequestLocked(d, viewer, now)
	if r == nil {
		return nil
	}
	return &EvidenceRequestView{EvidenceRequest: *r, State: evidenceRequestState(*r, now)}
}
