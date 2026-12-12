package handlers

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg" // registers JPEG for image.DecodeConfig
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"

	"core-backend/internal/services"
)

const (
	defaultVideoUploadLimitMB = 100
	defaultPhotoUploadLimitMB = 3

	// Upload purposes. An empty purpose means dispute evidence, which is what
	// every upload was before listing photos existed.
	purposeDisputeEvidence = "dispute_evidence"
	purposeListingPhoto    = "listing_photo"
	// ID and selfie photos for a manual identity check (private bucket).
	purposeIdentityDocument = "identity_document"
	// Photos of a device packed for shipping or return, and of a returned
	// device being checked. Private: only the buyer, seller and mediator see them.
	purposeShippingProof = "shipping_proof"
	// purposeProfilePhoto is a user's avatar photo: public, like listing
	// photos, and checked the same way.
	purposeProfilePhoto = "profile_photo"
	// purposeListingVideo is a listing's inspection video, recorded on the
	// sell page: public, and read back to check it carries no location.
	purposeListingVideo = "listing_video"
	// purposeChatPhoto is a photo sent in a trade chat: private, JPEG only
	// and checked for camera metadata, like shipping proof.
	purposeChatPhoto = "chat_photo"
	// purposeImeiPhoto is the photo of a device's IMEI or serial screen on
	// the sell page: private (it shows the full number public listings
	// mask), JPEG only and checked like a listing photo.
	purposeImeiPhoto = "imei_photo"

	// Listing photos are resized in the browser to at most 1600 px; these
	// bounds leave room for that and reject icons and oversized originals.
	maxListingPhotoSide = 4096
	minListingPhotoSide = 200
)

type MediaHandler struct {
	clientOnce    sync.Once
	client        *s3.Client
	presigner     *s3.PresignClient
	initErr       error
	privateBucket string
	publicBucket  string
	// publicBaseURL is where the public bucket is served (CDN_BASE_URL).
	publicBaseURL string
	region        string
	endpoint      string
	videoLimitMB  int64
	photoLimitMB  int64
	// listingVideoLimitMB caps an inspection video (MAX_LISTING_VIDEO_MB).
	listingVideoLimitMB int64
}

type mediaUploadRequest struct {
	FileType    string `json:"fileType"`
	FileSize    int64  `json:"fileSize"`
	ReferenceID string `json:"referenceId"`
	Purpose     string `json:"purpose,omitempty"`
}

// mediaTarget is where one kind of upload goes and how big it may be.
type mediaTarget struct {
	folder   string
	bucket   string
	maxBytes int64
	public   bool
	// checkPhoto reads the uploaded photo back and refuses it unless it is a
	// clean JPEG (no camera metadata such as GPS location).
	checkPhoto bool
	// checkVideo reads an inspection video back and refuses it unless it is
	// an MP4 or WebM with no location.
	checkVideo bool
}

func NewMediaHandler() *MediaHandler {
	return &MediaHandler{
		privateBucket:       os.Getenv("S3_PRIVATE_BUCKET_NAME"),
		publicBucket:        os.Getenv("S3_PUBLIC_BUCKET_NAME"),
		publicBaseURL:       strings.TrimRight(strings.TrimSpace(os.Getenv("CDN_BASE_URL")), "/"),
		region:              envOrDefault("S3_REGION", "eu-west-1"),
		endpoint:            os.Getenv("S3_ENDPOINT_URL"),
		videoLimitMB:        positiveEnvInt64("MAX_VIDEO_UPLOAD_MB", defaultVideoUploadLimitMB),
		photoLimitMB:        positiveEnvInt64("MAX_PHOTO_UPLOAD_MB", defaultPhotoUploadLimitMB),
		listingVideoLimitMB: positiveEnvInt64("MAX_LISTING_VIDEO_MB", defaultListingVideoLimitMB),
	}
}

func envOrDefault(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func positiveEnvInt64(name string, fallback int64) int64 {
	value, err := strconv.ParseInt(os.Getenv(name), 10, 64)
	if err != nil || value <= 0 {
		return fallback
	}
	return value
}

func (h *MediaHandler) s3Clients(r *http.Request) error {
	h.clientOnce.Do(func() {
		cfg, err := config.LoadDefaultConfig(r.Context(), config.WithRegion(h.region))
		if err != nil {
			h.initErr = fmt.Errorf("load object storage configuration: %w", err)
			return
		}
		h.client = s3.NewFromConfig(cfg, func(options *s3.Options) {
			if h.endpoint != "" {
				options.BaseEndpoint = aws.String(h.endpoint)
				options.UsePathStyle = true
			}
		})
		h.presigner = s3.NewPresignClient(h.client)
	})
	return h.initErr
}

func (h *MediaHandler) PresignUpload(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	var request mediaUploadRequest
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	target, err := h.uploadTarget(request.Purpose, request.FileType)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if request.FileSize <= 0 || request.FileSize > target.maxBytes {
		JSONError(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("File exceeds the %d MB upload limit", target.maxBytes/(1024*1024)))
		return
	}
	if target.bucket == "" || (target.public && h.publicBaseURL == "") {
		JSONError(w, http.StatusServiceUnavailable, "Object storage is not configured")
		return
	}
	if err := h.s3Clients(r); err != nil {
		JSONError(w, http.StatusServiceUnavailable, "Object storage is not configured")
		return
	}

	extension := extensionForContentType(request.FileType)
	key := fmt.Sprintf("%s/%s/%s%s", target.folder, userID.String(), uuid.NewString(), extension)
	presigned, err := h.presigner.PresignPutObject(r.Context(), &s3.PutObjectInput{
		Bucket:        aws.String(target.bucket),
		Key:           aws.String(key),
		ContentType:   aws.String(request.FileType),
		ContentLength: aws.Int64(request.FileSize),
	}, func(options *s3.PresignOptions) {
		options.Expires = 10 * time.Minute
	})
	if err != nil {
		JSONError(w, http.StatusServiceUnavailable, "Could not authorize the storage upload")
		return
	}

	response := map[string]interface{}{
		"uploadUrl":   presigned.URL,
		"key":         key,
		"s3Key":       key,
		"referenceId": request.ReferenceID,
		"expiresIn":   int((10 * time.Minute).Seconds()),
	}
	JSONSuccess(w, http.StatusOK, response)
}

func (h *MediaHandler) CompleteUpload(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	var request struct {
		Key      string `json:"key"`
		FileType string `json:"fileType"`
		Purpose  string `json:"purpose,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	target, err := h.uploadTarget(request.Purpose, request.FileType)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	bucket, maxBytes := target.bucket, target.maxBytes
	if bucket == "" || (target.public && h.publicBaseURL == "") {
		JSONError(w, http.StatusServiceUnavailable, "Object storage is not configured")
		return
	}
	prefix := fmt.Sprintf("%s/%s/", target.folder, userID.String())
	if !strings.HasPrefix(request.Key, prefix) || strings.Contains(request.Key, "..") || strings.Contains(request.Key, "\\") {
		JSONError(w, http.StatusForbidden, "The uploaded object does not belong to this account")
		return
	}
	if filepath.Ext(request.Key) != extensionForContentType(request.FileType) {
		JSONError(w, http.StatusBadRequest, "The uploaded file type does not match the authorized upload")
		return
	}
	if err := h.s3Clients(r); err != nil {
		JSONError(w, http.StatusServiceUnavailable, "Object storage is not configured")
		return
	}

	head, err := h.client.HeadObject(r.Context(), &s3.HeadObjectInput{
		Bucket: aws.String(bucket),
		Key:    aws.String(request.Key),
	})
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Uploaded object could not be verified")
		return
	}
	if head.ContentLength == nil || *head.ContentLength <= 0 || *head.ContentLength > maxBytes ||
		head.ContentType == nil || *head.ContentType != request.FileType {
		_, deleteErr := h.client.DeleteObject(r.Context(), &s3.DeleteObjectInput{
			Bucket: aws.String(bucket),
			Key:    aws.String(request.Key),
		})
		if deleteErr != nil {
			JSONError(w, http.StatusInternalServerError, "Upload validation failed and the object could not be removed")
			return
		}
		JSONError(w, http.StatusUnprocessableEntity, "Uploaded object failed size or content-type validation")
		return
	}

	// Photos are read back and checked before anyone can see them: the
	// browser is meant to have resized them and removed their metadata, but
	// someone could skip the website and upload an original.
	if target.checkPhoto || target.checkVideo {
		message := ""
		if target.checkPhoto {
			message = h.checkPublicPhoto(r, bucket, request.Key, maxBytes)
		} else {
			message = h.checkListingVideo(r, bucket, request.Key, strings.ToLower(request.FileType))
		}
		if message != "" {
			if _, deleteErr := h.client.DeleteObject(r.Context(), &s3.DeleteObjectInput{
				Bucket: aws.String(bucket),
				Key:    aws.String(request.Key),
			}); deleteErr != nil {
				JSONError(w, http.StatusInternalServerError, "Upload validation failed and the object could not be removed")
				return
			}
			JSONError(w, http.StatusUnprocessableEntity, message)
			return
		}
	}

	if !target.public {
		JSONSuccess(w, http.StatusOK, map[string]interface{}{
			"key":       request.Key,
			"sizeBytes": *head.ContentLength,
			"fileType":  request.FileType,
			"private":   true,
		})
		return
	}

	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"key":       request.Key,
		"sizeBytes": *head.ContentLength,
		"fileType":  request.FileType,
		"fileUrl":   h.publicBaseURL + "/" + request.Key,
		"private":   false,
	})
}

// checkPublicPhoto downloads an uploaded listing photo and returns why it is
// not acceptable, or "" when it is.
func (h *MediaHandler) checkPublicPhoto(r *http.Request, bucket, key string, maxBytes int64) string {
	object, err := h.client.GetObject(r.Context(), &s3.GetObjectInput{
		Bucket: aws.String(bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return "Uploaded photo could not be verified"
	}
	defer object.Body.Close()
	data, err := io.ReadAll(io.LimitReader(object.Body, maxBytes+1))
	if err != nil || int64(len(data)) > maxBytes {
		return "Uploaded photo could not be verified"
	}
	if err := validateListingPhoto(data); err != nil {
		return err.Error()
	}
	return ""
}

// validateListingPhoto accepts a JPEG of sensible size that carries no EXIF
// or XMP metadata (where phones store GPS location and device serials).
func validateListingPhoto(data []byte) error {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format != "jpeg" {
		return errors.New("The photo isn't a valid JPEG image")
	}
	if config.Width > maxListingPhotoSide || config.Height > maxListingPhotoSide {
		return fmt.Errorf("The photo is too large; use at most %d pixels per side", maxListingPhotoSide)
	}
	if config.Width < minListingPhotoSide || config.Height < minListingPhotoSide {
		return fmt.Errorf("The photo is too small; use at least %d pixels per side", minListingPhotoSide)
	}
	if jpegHasMetadata(data) {
		return errors.New("The photo still contains camera metadata such as location; upload it through the Scrowpoint website")
	}
	return nil
}

// jpegHasMetadata reports whether a JPEG has an APP1 segment (EXIF or XMP)
// before its image data. It walks the segment headers up to start-of-scan.
func jpegHasMetadata(data []byte) bool {
	if len(data) < 4 || data[0] != 0xFF || data[1] != 0xD8 {
		return true // not a JPEG we can inspect: treat as unsafe
	}
	i := 2
	for i+4 <= len(data) {
		if data[i] != 0xFF {
			return true
		}
		marker := data[i+1]
		if marker == 0xFF { // fill byte
			i++
			continue
		}
		if marker == 0xDA { // start of scan: no more header segments
			return false
		}
		if marker == 0xE1 { // APP1: EXIF or XMP
			return true
		}
		if marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
			i += 2 // markers without a length
			continue
		}
		length := int(data[i+2])<<8 | int(data[i+3])
		if length < 2 {
			return true
		}
		i += 2 + length
	}
	return true
}

func (h *MediaHandler) PrivateEvidenceDownloadURL(r *http.Request, key string) (string, error) {
	if err := validatePrivateEvidenceKey(key); err != nil && !services.IsProofKey(key) && !services.IsProcessedEvidenceKey(key) {
		return "", err
	}
	if h.privateBucket == "" {
		return "", errors.New("S3_PRIVATE_BUCKET_NAME is required")
	}
	if err := h.s3Clients(r); err != nil {
		return "", err
	}

	presigned, err := h.presigner.PresignGetObject(r.Context(), &s3.GetObjectInput{
		Bucket:               aws.String(h.privateBucket),
		Key:                  aws.String(key),
		ResponseCacheControl: aws.String("no-store"),
	}, func(options *s3.PresignOptions) {
		options.Expires = 5 * time.Minute
	})
	if err != nil {
		return "", fmt.Errorf("presign private evidence download: %w", err)
	}
	return presigned.URL, nil
}

// ChatPhotoURL returns a 5-minute link to a trade-chat photo. Callers have
// already checked the viewer may read the chat.
func (h *MediaHandler) ChatPhotoURL(r *http.Request, key string) (string, error) {
	if !services.IsChatPhotoKey(key) {
		return "", errors.New("invalid chat photo key")
	}
	if h.privateBucket == "" {
		return "", errors.New("S3_PRIVATE_BUCKET_NAME is required")
	}
	if err := h.s3Clients(r); err != nil {
		return "", err
	}
	presigned, err := h.presigner.PresignGetObject(r.Context(), &s3.GetObjectInput{
		Bucket:               aws.String(h.privateBucket),
		Key:                  aws.String(key),
		ResponseCacheControl: aws.String("private, max-age=300"),
	}, func(options *s3.PresignOptions) {
		options.Expires = 5 * time.Minute
	})
	if err != nil {
		return "", fmt.Errorf("presign chat photo: %w", err)
	}
	return presigned.URL, nil
}

// imeiPhotoLinkTTL is how long a link to an IMEI photo works.
const imeiPhotoLinkTTL = 5 * time.Minute

// ImeiPhotoURL returns a 5-minute link to a listing's private IMEI photo.
// Callers have already checked the viewer may see it
// (services.ImeiPhotoKeyForOrder, ImeiPhotoKeyForSeller).
func (h *MediaHandler) ImeiPhotoURL(r *http.Request, key string) (string, error) {
	if !services.IsImeiPhotoKey(key) {
		return "", errors.New("invalid IMEI photo key")
	}
	if h.privateBucket == "" {
		return "", errors.New("S3_PRIVATE_BUCKET_NAME is required")
	}
	if err := h.s3Clients(r); err != nil {
		return "", err
	}
	presigned, err := h.presigner.PresignGetObject(r.Context(), &s3.GetObjectInput{
		Bucket:               aws.String(h.privateBucket),
		Key:                  aws.String(key),
		ResponseCacheControl: aws.String("no-store"),
	}, func(options *s3.PresignOptions) {
		options.Expires = imeiPhotoLinkTTL
	})
	if err != nil {
		return "", fmt.Errorf("presign IMEI photo: %w", err)
	}
	return presigned.URL, nil
}

// ownPublicURL reports whether url is a file on Scrowpoint's public storage
// (CDN_BASE_URL), the only stored link an old chat message may still show.
func (h *MediaHandler) ownPublicURL(url string) bool {
	if h == nil || h.publicBaseURL == "" {
		return false
	}
	rest, ok := strings.CutPrefix(url, h.publicBaseURL+"/")
	return ok && rest != "" && !strings.Contains(rest, "..") && !strings.ContainsAny(rest, "?#\\")
}

// identityPhotoLimitBytes caps an ID or selfie photo (phone photos are
// usually 2-6 MB).
const identityPhotoLimitBytes = 12 * 1024 * 1024

// IdentityDocumentURL returns a 5-minute link to a manual-review ID or selfie
// photo that ownerID uploaded, for an admin to look at.
func (h *MediaHandler) IdentityDocumentURL(r *http.Request, ownerID uuid.UUID, key string) (string, error) {
	if !services.ValidIdentityDocumentKey(ownerID, key) {
		return "", errors.New("invalid identity document key")
	}
	if h.privateBucket == "" {
		return "", errors.New("S3_PRIVATE_BUCKET_NAME is required")
	}
	if err := h.s3Clients(r); err != nil {
		return "", err
	}
	presigned, err := h.presigner.PresignGetObject(r.Context(), &s3.GetObjectInput{
		Bucket:               aws.String(h.privateBucket),
		Key:                  aws.String(key),
		ResponseCacheControl: aws.String("no-store"),
	}, func(options *s3.PresignOptions) {
		options.Expires = 5 * time.Minute
	})
	if err != nil {
		return "", fmt.Errorf("presign identity document: %w", err)
	}
	return presigned.URL, nil
}

// errInvalidEvidenceKey means a stored evidence reference isn't a key in our
// private storage (an outside link, say), so it is never presigned.
var errInvalidEvidenceKey = errors.New("invalid private evidence key")

func validatePrivateEvidenceKey(key string) error {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != "dispute_evidence" {
		return errInvalidEvidenceKey
	}
	if _, err := uuid.Parse(parts[1]); err != nil {
		return errInvalidEvidenceKey
	}
	extension := strings.ToLower(filepath.Ext(parts[2]))
	if extension != ".mp4" && extension != ".mov" && extension != ".webm" {
		return errInvalidEvidenceKey
	}
	if _, err := uuid.Parse(strings.TrimSuffix(parts[2], extension)); err != nil {
		return errInvalidEvidenceKey
	}
	return nil
}

func (h *MediaHandler) uploadTarget(purpose, contentType string) (mediaTarget, error) {
	switch purpose {
	case purposeListingPhoto:
		// The browser re-encodes every listing photo as JPEG, which also
		// drops its metadata.
		if !strings.EqualFold(contentType, "image/jpeg") {
			return mediaTarget{}, errors.New("Listing photos must be JPEG images")
		}
		return mediaTarget{
			folder:     services.ListingPhotoFolder,
			bucket:     h.publicBucket,
			maxBytes:   h.photoLimitMB * 1024 * 1024,
			public:     true,
			checkPhoto: true,
		}, nil
	case purposeListingVideo:
		switch strings.ToLower(contentType) {
		case "video/mp4", "video/webm":
		default:
			return mediaTarget{}, errors.New("Listing videos must be MP4 or WebM recordings")
		}
		return mediaTarget{
			folder:     services.ListingVideoFolder,
			bucket:     h.publicBucket,
			maxBytes:   h.listingVideoLimitMB * 1024 * 1024,
			public:     true,
			checkVideo: true,
		}, nil
	case purposeProfilePhoto:
		if !strings.EqualFold(contentType, "image/jpeg") {
			return mediaTarget{}, errors.New("Profile photos must be JPEG images")
		}
		return mediaTarget{
			folder:     services.ProfilePhotoFolder,
			bucket:     h.publicBucket,
			maxBytes:   h.photoLimitMB * 1024 * 1024,
			public:     true,
			checkPhoto: true,
		}, nil
	case purposeShippingProof:
		// Re-encoded as JPEG in the browser, like listing photos, so the
		// other party never gets the photographer's location.
		if !strings.EqualFold(contentType, "image/jpeg") {
			return mediaTarget{}, errors.New("Shipping photos must be JPEG images")
		}
		return mediaTarget{
			folder:     services.ShippingProofFolder,
			bucket:     h.privateBucket,
			maxBytes:   h.photoLimitMB * 1024 * 1024,
			checkPhoto: true,
		}, nil
	case purposeChatPhoto:
		if !strings.EqualFold(contentType, "image/jpeg") {
			return mediaTarget{}, errors.New("Chat photos must be JPEG images")
		}
		return mediaTarget{
			folder:     services.ChatPhotoFolder,
			bucket:     h.privateBucket,
			maxBytes:   h.photoLimitMB * 1024 * 1024,
			checkPhoto: true,
		}, nil
	case purposeImeiPhoto:
		if !strings.EqualFold(contentType, "image/jpeg") {
			return mediaTarget{}, errors.New("IMEI photos must be JPEG images")
		}
		return mediaTarget{
			folder:     services.ImeiPhotoFolder,
			bucket:     h.privateBucket,
			maxBytes:   h.photoLimitMB * 1024 * 1024,
			checkPhoto: true,
		}, nil
	case purposeIdentityDocument:
		switch strings.ToLower(contentType) {
		case "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif":
		default:
			return mediaTarget{}, errors.New("ID photos must be JPEG, PNG, WebP or HEIC images")
		}
		return mediaTarget{
			folder:   services.IdentityDocumentFolder,
			bucket:   h.privateBucket,
			maxBytes: identityPhotoLimitBytes,
		}, nil
	case "", purposeDisputeEvidence:
		if !strings.HasPrefix(contentType, "video/") {
			return mediaTarget{}, errors.New("Only video evidence can use direct uploads")
		}
		if extensionForContentType(contentType) == "" {
			return mediaTarget{}, errors.New("Unsupported media content type")
		}
		return mediaTarget{
			folder:   "dispute_evidence",
			bucket:   h.privateBucket,
			maxBytes: h.videoLimitMB * 1024 * 1024,
		}, nil
	default:
		return mediaTarget{}, errors.New("Unknown upload purpose")
	}
}

func extensionForContentType(contentType string) string {
	switch strings.ToLower(contentType) {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/heic":
		return ".heic"
	case "image/heif":
		return ".heif"
	case "video/mp4":
		return ".mp4"
	case "video/quicktime":
		return ".mov"
	case "video/webm":
		return ".webm"
	default:
		return ""
	}
}
