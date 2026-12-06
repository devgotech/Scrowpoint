package handlers

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
)

// testJPEG encodes a plain JPEG. Go's encoder writes no EXIF or XMP, like a
// browser canvas.
func testJPEG(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for x := 0; x < width; x++ {
		img.Set(x, x%height, color.RGBA{R: 200, A: 255})
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatalf("encode jpeg: %v", err)
	}
	return buf.Bytes()
}

// withEXIF inserts an APP1 Exif segment after the start-of-image marker, as a
// phone camera would.
func withEXIF(data []byte) []byte {
	payload := []byte("Exif\x00\x00GPS-would-be-here")
	length := len(payload) + 2
	segment := append([]byte{0xFF, 0xE1, byte(length >> 8), byte(length)}, payload...)
	out := append([]byte{}, data[:2]...)
	out = append(out, segment...)
	return append(out, data[2:]...)
}

func TestUploadTargetForListingPhotos(t *testing.T) {
	handler := &MediaHandler{privateBucket: "private-media", publicBucket: "public-media", photoLimitMB: 3}

	target, err := handler.uploadTarget(purposeListingPhoto, "image/jpeg")
	if err != nil {
		t.Fatalf("uploadTarget: %v", err)
	}
	if target.folder != "listing_photos" || target.bucket != "public-media" || !target.public || target.maxBytes != 3*1024*1024 {
		t.Fatalf("unexpected target: %+v", target)
	}
	for _, contentType := range []string{"image/png", "image/webp", "image/heic", "video/mp4"} {
		if _, err := handler.uploadTarget(purposeListingPhoto, contentType); err == nil {
			t.Errorf("listing photo accepted %s", contentType)
		}
	}
	if _, err := handler.uploadTarget("avatar", "image/jpeg"); err == nil {
		t.Error("unknown purpose accepted")
	}
}

func TestValidateListingPhoto(t *testing.T) {
	clean := testJPEG(t, 800, 600)
	if err := validateListingPhoto(clean); err != nil {
		t.Fatalf("clean photo rejected: %v", err)
	}
	for name, data := range map[string][]byte{
		"exif":      withEXIF(clean),
		"too small": testJPEG(t, 120, 90),
		"not jpeg":  []byte("\x89PNG\r\n\x1a\nnot really"),
		"empty":     {},
	} {
		t.Run(name, func(t *testing.T) {
			if err := validateListingPhoto(data); err == nil {
				t.Fatal("photo accepted")
			}
		})
	}
}

// fakeBucket is a minimal S3 endpoint: PUT stores, HEAD/GET read, DELETE removes.
type fakeBucket struct {
	mu      sync.Mutex
	objects map[string][]byte
	types   map[string]string
}

func (b *fakeBucket) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b.mu.Lock()
	defer b.mu.Unlock()
	key := r.URL.Path
	switch r.Method {
	case http.MethodPut:
		data, _ := io.ReadAll(r.Body)
		b.objects[key] = data
		b.types[key] = r.Header.Get("Content-Type")
	case http.MethodHead, http.MethodGet:
		data, ok := b.objects[key]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", b.types[key])
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		if r.Method == http.MethodGet {
			_, _ = w.Write(data)
		}
	case http.MethodDelete:
		delete(b.objects, key)
		w.WriteHeader(http.StatusNoContent)
	}
}

func TestCompleteListingPhotoChecksTheUploadedFile(t *testing.T) {
	bucket := &fakeBucket{objects: map[string][]byte{}, types: map[string]string{}}
	server := httptest.NewServer(bucket)
	defer server.Close()
	t.Setenv("AWS_ACCESS_KEY_ID", "test")
	t.Setenv("AWS_SECRET_ACCESS_KEY", "test")

	handler := &MediaHandler{
		publicBucket:  "public-media",
		publicBaseURL: "https://media.example.test",
		region:        "auto",
		endpoint:      server.URL,
		photoLimitMB:  3,
	}
	userID := uuid.New()

	complete := func(key string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{"key": key, "fileType": "image/jpeg", "purpose": purposeListingPhoto})
		recorder := httptest.NewRecorder()
		handler.CompleteUpload(recorder, httptest.NewRequest(http.MethodPost, "/api/media/complete", bytes.NewReader(body)), userID)
		return recorder
	}
	store := func(data []byte) string {
		key := "listing_photos/" + userID.String() + "/" + uuid.NewString() + ".jpg"
		bucket.objects["/public-media/"+key] = data
		bucket.types["/public-media/"+key] = "image/jpeg"
		return key
	}

	cleanKey := store(testJPEG(t, 800, 600))
	recorder := complete(cleanKey)
	if recorder.Code != http.StatusOK {
		t.Fatalf("clean photo: status %d, body %s", recorder.Code, recorder.Body.String())
	}
	var ok struct {
		Data struct {
			FileURL string `json:"fileUrl"`
			Private bool   `json:"private"`
		} `json:"data"`
	}
	_ = json.Unmarshal(recorder.Body.Bytes(), &ok)
	if ok.Data.FileURL != "https://media.example.test/"+cleanKey || ok.Data.Private {
		t.Errorf("clean photo response = %+v", ok.Data)
	}

	exifKey := store(withEXIF(testJPEG(t, 800, 600)))
	recorder = complete(exifKey)
	if recorder.Code != http.StatusUnprocessableEntity || !strings.Contains(recorder.Body.String(), "metadata") {
		t.Fatalf("photo with EXIF: status %d, body %s", recorder.Code, recorder.Body.String())
	}
	if _, still := bucket.objects["/public-media/"+exifKey]; still {
		t.Error("photo with EXIF was left in the public bucket")
	}

	otherKey := "listing_photos/" + uuid.NewString() + "/" + uuid.NewString() + ".jpg"
	if recorder := complete(otherKey); recorder.Code != http.StatusForbidden {
		t.Errorf("another user's key: status %d, want 403", recorder.Code)
	}
}
