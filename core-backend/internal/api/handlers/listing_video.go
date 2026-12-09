package handlers

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"

	"core-backend/internal/services"
)

// Inspection videos are recorded in the browser (MediaRecorder), which
// writes no GPS location or device details. Someone could skip the website
// and upload a phone's own video, so each upload is read back and refused
// if it isn't an MP4 or WebM, or if an MP4 carries a location.

const (
	defaultListingVideoLimitMB = 60
	// maxMoovBytes caps the MP4 metadata box read into memory. A 90-second
	// recording's is well under 1 MB; the video data itself is skipped.
	maxMoovBytes = 8 << 20
)

var errVideoFormat = errors.New("The video isn't a valid MP4 or WebM recording")

// mp4LocationMarkers are where MP4 and QuickTime files keep a location:
// the ©xyz and loci boxes, and Apple's com.apple.quicktime.location keys.
var mp4LocationMarkers = [][]byte{
	{0xA9, 'x', 'y', 'z'},
	[]byte("loci"),
	[]byte("quicktime.location"),
}

// checkListingVideo reads an uploaded inspection video back from storage
// and returns why it is not acceptable, or "" when it is.
func (h *MediaHandler) checkListingVideo(r *http.Request, bucket, key, contentType string) string {
	object, err := h.client.GetObject(r.Context(), &s3.GetObjectInput{
		Bucket: aws.String(bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return "Uploaded video could not be verified"
	}
	defer object.Body.Close()
	if err := validateListingVideo(object.Body, contentType); err != nil {
		return err.Error()
	}
	return ""
}

// validateListingVideo checks a video's container and, for MP4, that its
// metadata holds no location.
func validateListingVideo(body io.Reader, contentType string) error {
	switch contentType {
	case "video/webm":
		head := make([]byte, 4)
		if _, err := io.ReadFull(body, head); err != nil || !bytes.Equal(head, []byte{0x1A, 0x45, 0xDF, 0xA3}) {
			return errVideoFormat
		}
		return nil
	case "video/mp4":
		return validateMP4(body)
	}
	return errVideoFormat
}

// validateMP4 walks the top-level boxes: it must start with ftyp and have a
// moov box, and no moov box may mention a location. Media data is skipped.
func validateMP4(body io.Reader) error {
	header := make([]byte, 8)
	first, sawMoov := true, false
	for {
		if _, err := io.ReadFull(body, header); err != nil {
			if errors.Is(err, io.EOF) && !first {
				break
			}
			return errVideoFormat
		}
		size := uint64(binary.BigEndian.Uint32(header[:4]))
		kind := string(header[4:8])
		headerLen := uint64(8)
		if size == 1 {
			large := make([]byte, 8)
			if _, err := io.ReadFull(body, large); err != nil {
				return errVideoFormat
			}
			size = binary.BigEndian.Uint64(large)
			headerLen = 16
		}
		if first && kind != "ftyp" {
			return errVideoFormat
		}
		first = false
		if size == 0 {
			// The last box runs to the end of the file.
			if kind == "moov" {
				return errVideoFormat
			}
			break
		}
		if size < headerLen {
			return errVideoFormat
		}
		rest := size - headerLen
		if kind == "moov" {
			if rest > maxMoovBytes {
				return errVideoFormat
			}
			moov := make([]byte, rest)
			if _, err := io.ReadFull(body, moov); err != nil {
				return errVideoFormat
			}
			for _, marker := range mp4LocationMarkers {
				if bytes.Contains(moov, marker) {
					return errors.New("The video carries a location. Record it on the sell page instead of uploading a saved video")
				}
			}
			sawMoov = true
			continue
		}
		if _, err := io.CopyN(io.Discard, body, int64(rest)); err != nil {
			return errVideoFormat
		}
	}
	if !sawMoov {
		return errVideoFormat
	}
	return nil
}

// HandleListingVideo adds or replaces the inspection video on one of the
// seller's published listings (POST /api/listings/{id}/video, with mediaUrl
// and durationSec) or removes it (DELETE). A draft's video goes through
// /api/listings/draft/media with mediaType "video".
func (h *ListingHandler) HandleListingVideo(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 {
		JSONError(w, http.StatusNotFound, "Not found")
		return
	}
	listingID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing UUID")
		return
	}
	switch r.Method {
	case http.MethodPost:
		var in services.MediaUploadInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		video, err := h.listingService.SetListingVideo(r.Context(), sellerID, listingID, in)
		if err != nil {
			JSONError(w, listingChangeStatus(err), err.Error())
			return
		}
		JSONSuccess(w, http.StatusCreated, video)
	case http.MethodDelete:
		if err := h.listingService.RemoveListingVideo(r.Context(), sellerID, listingID); err != nil {
			JSONError(w, listingChangeStatus(err), err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Video removed"})
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// listingChangeStatus maps a listing change error to its HTTP status.
func listingChangeStatus(err error) int {
	switch {
	case err.Error() == "listing not found":
		return http.StatusNotFound
	case strings.HasPrefix(err.Error(), "forbidden"):
		return http.StatusForbidden
	case errors.Is(err, services.ErrListingInEscrow), errors.Is(err, services.ErrListingSold):
		return http.StatusConflict
	}
	return http.StatusBadRequest
}
