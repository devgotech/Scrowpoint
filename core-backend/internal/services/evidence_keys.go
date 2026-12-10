package services

import (
	"errors"
	"path"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// DisputeEvidenceFolder is the private-storage folder for dispute videos,
// uploaded with purpose "dispute_evidence" (or no purpose).
const DisputeEvidenceFolder = "dispute_evidence"

// Errors for dispute evidence.
var (
	ErrEvidenceNotOurs = errors.New("that file wasn't uploaded from your account to Scrowpoint; upload it again")
	ErrEvidenceType    = errors.New("evidenceType must be photo, video or tracking")
)

// ValidEvidenceVideoKey reports whether key is a dispute video uploaded by
// owner: "dispute_evidence/<owner>/<uuid>.mp4|.mov|.webm".
func ValidEvidenceVideoKey(key string, owner uuid.UUID) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != DisputeEvidenceFolder || parts[1] != owner.String() {
		return false
	}
	ext := path.Ext(parts[2])
	switch ext {
	case ".mp4", ".mov", ".webm":
	default:
		return false
	}
	_, err := uuid.Parse(strings.TrimSuffix(parts[2], ext))
	return err == nil
}

// checkEvidenceKey accepts only a file the submitter uploaded to our private
// storage for evidence: a video from a dispute_evidence upload, or a photo
// (or a waybill photo for "tracking") from a shipping_proof upload. Links
// and other people's files are refused, so neither side can point the
// mediator at an outside image such as someone else's courier receipt.
func checkEvidenceKey(kind db.EvidenceType, key string, submitter uuid.UUID) error {
	switch kind {
	case db.EvidenceTypeVideo:
		if !ValidEvidenceVideoKey(key, submitter) {
			return ErrEvidenceNotOurs
		}
	case db.EvidenceTypePhoto, db.EvidenceTypeTracking:
		if !ValidProofKey(key, submitter) {
			return ErrEvidenceNotOurs
		}
	default:
		return ErrEvidenceType
	}
	return nil
}
