package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"core-backend/internal/services"
)

func TestCaseTakingErrorsMapToStatuses(t *testing.T) {
	for _, c := range []struct {
		err  error
		want int
	}{
		{services.ErrCaseTaken, http.StatusConflict},
		{services.ErrCaseNotOpen, http.StatusConflict},
		{services.ErrCaseChanged, http.StatusConflict},
		{services.ErrCaseNeedsSenior, http.StatusForbidden},
		{services.ErrAppealOwnRuling, http.StatusForbidden},
		{services.ErrOwnDispute, http.StatusForbidden},
		{services.ErrDisputeNotFound, http.StatusNotFound},
	} {
		recorder := httptest.NewRecorder()
		writeDisputeError(recorder, c.err)
		if recorder.Code != c.want {
			t.Errorf("%v: status %d, want %d", c.err, recorder.Code, c.want)
		}
	}
}
