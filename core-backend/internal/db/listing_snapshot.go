package db

import (
	"sort"
	"time"
)

// ListingSnapshot is a frozen copy of the listing's facts, taken when an order
// is created (E7), so a later edit to the listing can't change what the buyer
// was promised. It never holds the full IMEI or serial, only its last 4 digits.
type ListingSnapshot struct {
	Category      string            `json:"category,omitempty"`
	Brand         string            `json:"brand"`
	Model         string            `json:"model"`
	Storage       string            `json:"storage,omitempty"`
	Color         string            `json:"color,omitempty"`
	Condition     DeviceCondition   `json:"condition"`
	BatteryHealth int               `json:"batteryHealth,omitempty"`
	Price         float64           `json:"price"`
	Currency      string            `json:"currency,omitempty"`
	Description   string            `json:"description,omitempty"`
	Origin        string            `json:"origin,omitempty"`
	Faults        []string          `json:"faults,omitempty"`
	Repairs       []string          `json:"repairs,omitempty"`
	InTheBox      []string          `json:"inTheBox,omitempty"`
	WarrantyUntil string            `json:"warrantyUntil,omitempty"`
	Specs         map[string]string `json:"specs,omitempty"`
	IMEILast4     string            `json:"imeiLast4,omitempty"`
	IMEIVerified  bool              `json:"imeiVerified,omitempty"`
	// Photos are the listing's photo URLs in display order (no videos).
	Photos []string `json:"photos,omitempty"`
	// Videos are the listing's inspection video(s). Orders made before this
	// field existed have none; the case then falls back to the live listing.
	Videos  []ListingVideo `json:"videos,omitempty"`
	TakenAt time.Time      `json:"takenAt"`
}

// ListingVideo is a listing's video as the mediator plays it. Listing videos
// are public (served from the media bucket's CDN address), so these are plain
// links, never storage keys.
type ListingVideo struct {
	URL         string `json:"url"`
	PosterURL   string `json:"posterUrl,omitempty"`
	PlaybackURL string `json:"playbackUrl,omitempty"`
	DurationSec int    `json:"durationSec,omitempty"`
}

// ListingVideos are the videos among media (not deleted), in display order.
func ListingVideos(media []ListingMedia) []ListingVideo {
	var out []ListingVideo
	sorted := make([]ListingMedia, 0, len(media))
	for _, m := range media {
		if m.DeletedAt == nil && m.MediaType == "video" && m.MediaURL != "" {
			sorted = append(sorted, m)
		}
	}
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].SortOrder < sorted[j].SortOrder })
	for _, m := range sorted {
		out = append(out, ListingVideo{URL: m.MediaURL, PosterURL: m.PosterURL, PlaybackURL: m.PlaybackURL, DurationSec: m.DurationSec})
	}
	return out
}

func copyStrings(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	return append([]string(nil), in...)
}

// NewListingSnapshot copies l's facts at time now. Slices and maps are
// copied, so later changes to l don't reach the snapshot.
func NewListingSnapshot(l *Listing, now time.Time) *ListingSnapshot {
	if l == nil {
		return nil
	}
	last4 := l.IMEILast4
	if last4 == "" && len(l.IMEI) >= 4 {
		last4 = l.IMEI[len(l.IMEI)-4:]
	}
	snap := &ListingSnapshot{
		Category: l.Category, Brand: l.Brand, Model: l.Model, Storage: l.Storage,
		Color: l.Color, Condition: l.Condition, BatteryHealth: l.BatteryHealth,
		Price: l.Price, Currency: l.Currency, Description: l.Description,
		Origin: l.Origin, WarrantyUntil: l.WarrantyUntil,
		Faults: copyStrings(l.Faults), Repairs: copyStrings(l.Repairs), InTheBox: copyStrings(l.InTheBox),
		IMEILast4: last4, IMEIVerified: l.IMEIVerified,
		TakenAt: now,
	}
	if len(l.Specs) > 0 {
		snap.Specs = make(map[string]string, len(l.Specs))
		for k, v := range l.Specs {
			snap.Specs[k] = v
		}
	}
	media := make([]ListingMedia, 0, len(l.Media))
	for _, m := range l.Media {
		if m.DeletedAt == nil && m.MediaType != "video" && m.MediaURL != "" {
			media = append(media, m)
		}
	}
	sort.SliceStable(media, func(i, j int) bool { return media[i].SortOrder < media[j].SortOrder })
	for _, m := range media {
		snap.Photos = append(snap.Photos, m.MediaURL)
	}
	snap.Videos = ListingVideos(l.Media)
	return snap
}
