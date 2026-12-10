package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"core-backend/internal/services"
)

func TestSearchListingsRejectsBadDetailFilters(t *testing.T) {
	h := NewListingHandler(services.NewListingService(services.NewAuthService()))
	for query, want := range map[string]int{
		"origin=new_sealed": http.StatusOK,
		"origin=mars":       http.StatusBadRequest,
		"minRam=8":          http.StatusOK,
		"minRam=0":          http.StatusBadRequest,
		"minRam=129":        http.StatusBadRequest,
		"minRam=abc":        http.StatusBadRequest,
		"storage=256GB":     http.StatusOK,
	} {
		rec := httptest.NewRecorder()
		h.searchListings(rec, httptest.NewRequest(http.MethodGet, "/api/listings?"+query, nil))
		if rec.Code != want {
			t.Errorf("%s -> %d, want %d", query, rec.Code, want)
		}
	}
}
