package handlers

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func mp4Box(kind string, body []byte) []byte {
	out := make([]byte, 8, 8+len(body))
	binary.BigEndian.PutUint32(out, uint32(8+len(body)))
	copy(out[4:], kind)
	return append(out, body...)
}

func TestValidateListingVideo(t *testing.T) {
	ftyp := mp4Box("ftyp", []byte("isom\x00\x00\x02\x00isomiso2avc1mp41"))
	cleanMoov := mp4Box("moov", mp4Box("mvhd", make([]byte, 100)))
	mdat := mp4Box("mdat", bytes.Repeat([]byte{0xA9, 'x', 'y', 'z', 'l', 'o', 'c', 'i'}, 64)) // media bytes are never searched
	join := func(parts ...[]byte) []byte { return bytes.Join(parts, nil) }

	cases := []struct {
		name, contentType string
		data              []byte
		ok                bool
	}{
		{"clean mp4", "video/mp4", join(ftyp, cleanMoov, mdat), true},
		{"fragmented mp4", "video/mp4", join(ftyp, cleanMoov, mp4Box("moof", nil), mdat), true},
		{"mp4 with ©xyz", "video/mp4", join(ftyp, mp4Box("moov", mp4Box("udta", mp4Box("\xa9xyz", []byte("+06.5244+003.3792/")))), mdat), false},
		{"mp4 with loci", "video/mp4", join(ftyp, mp4Box("moov", mp4Box("udta", mp4Box("loci", make([]byte, 20)))), mdat), false},
		{"mp4 with Apple location key", "video/mp4", join(ftyp, mp4Box("moov", mp4Box("meta", []byte("mdtacom.apple.quicktime.location.ISO6709"))), mdat), false},
		{"mp4 without moov", "video/mp4", join(ftyp, mdat), false},
		{"not an mp4", "video/mp4", []byte("hello, this is not a video at all"), false},
		{"truncated box", "video/mp4", join(ftyp, cleanMoov[:20]), false},
		{"webm", "video/webm", []byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81}, true},
		{"fake webm", "video/webm", []byte("RIFF....WEBP"), false},
		{"quicktime", "video/quicktime", join(ftyp, cleanMoov), false},
	}
	for _, c := range cases {
		err := validateListingVideo(bytes.NewReader(c.data), c.contentType)
		if (err == nil) != c.ok {
			t.Errorf("%s: err = %v, want ok=%v", c.name, err, c.ok)
		}
	}
}

func TestUploadTargetForListingVideo(t *testing.T) {
	h := &MediaHandler{publicBucket: "public", listingVideoLimitMB: 60}
	target, err := h.uploadTarget(purposeListingVideo, "video/webm")
	if err != nil || !target.public || !target.checkVideo || target.bucket != "public" || target.maxBytes != 60<<20 || target.folder != "listing_videos" {
		t.Fatalf("listing video target = %+v, %v", target, err)
	}
	for _, ct := range []string{"video/quicktime", "image/jpeg", ""} {
		if _, err := h.uploadTarget(purposeListingVideo, ct); err == nil {
			t.Errorf("listing video accepted %q", ct)
		}
	}
}
