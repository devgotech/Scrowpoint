package handlers

import (
	"encoding/json"
	"net/http"

	"core-backend/internal/services"
)

type StandardResponse struct {
	Data  interface{} `json:"data"`
	Error *string     `json:"error"`
}

type PaginatedData struct {
	Items interface{} `json:"items"`
	Total int         `json:"total"`
	Page  int         `json:"page"`
	Limit int         `json:"limit"`
}

func JSONSuccess(w http.ResponseWriter, statusCode int, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(StandardResponse{
		Data:  data,
		Error: nil,
	})
}

func JSONError(w http.ResponseWriter, statusCode int, errMsg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(StandardResponse{
		Data:  nil,
		Error: &errMsg,
	})
}

// refuseStaff answers 403 when err says a staff account tried something staff
// accounts can't do (buy, sell, be paid, get perks). It reports whether it did.
func refuseStaff(w http.ResponseWriter, err error) bool {
	if !services.IsStaffRefusal(err) {
		return false
	}
	JSONError(w, http.StatusForbidden, err.Error())
	return true
}
