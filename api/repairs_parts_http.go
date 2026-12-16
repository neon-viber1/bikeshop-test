package main

import (
	"errors"
	"net/http"
	"strings"
)

func registerRepairPartRoutes(mux *http.ServeMux, a *apiServer) {
	mux.HandleFunc("POST /api/repairs/{id}/parts", a.addRepairPart)
	mux.HandleFunc("PATCH /api/repairs/{id}/parts/{lineId}", a.patchRepairPart)
	mux.HandleFunc("DELETE /api/repairs/{id}/parts/{lineId}", a.deleteRepairPart)
	mux.HandleFunc("PUT /api/repairs/{id}/labour", a.putLabour)
}

func repairLineError(w http.ResponseWriter, err error) {
	var se *StockError
	var stale *StaleError
	switch {
	case errors.As(err, &stale):
		w.Header().Set("ETag", stale.Current.ETag())
		writeJSON(w, http.StatusPreconditionFailed, stale.Current)
	case errors.Is(err, ErrPreconditionRequired):
		writeError(w, http.StatusPreconditionRequired, "If-Match", "If-Match header is required")
	case errors.As(err, &se):
		writeError(w, http.StatusConflict, "quantity", se.Error())
	case errors.Is(err, ErrRepairLocked):
		writeError(w, http.StatusConflict, "status", err.Error())
	case errors.Is(err, ErrPartNotFound):
		writeError(w, http.StatusNotFound, "partId", "part not found")
	case errors.Is(err, ErrLineNotFound):
		writeError(w, http.StatusNotFound, "lineId", "part line not found")
	default:
		writeStoreError(w, err)
	}
}

// quantityOK checks that a decoded JSON number is a positive integer.
func quantityOK(w http.ResponseWriter, q *int) bool {
	if q == nil || *q < 1 {
		writeError(w, http.StatusBadRequest, "quantity", "quantity must be an integer of at least 1")
		return false
	}
	return true
}

func (a *apiServer) addRepairPart(w http.ResponseWriter, r *http.Request) {
	var in struct {
		PartID   string `json:"partId"`
		Quantity *int   `json:"quantity"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if strings.TrimSpace(in.PartID) == "" {
		writeError(w, http.StatusBadRequest, "partId", "partId is required")
		return
	}
	if !quantityOK(w, in.Quantity) {
		return
	}
	rep, err := a.store.AddRepairPart(r.PathValue("id"), strings.TrimSpace(in.PartID), *in.Quantity, r.Header.Get("If-Match"))
	if err != nil {
		repairLineError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusCreated, rep)
}

func (a *apiServer) patchRepairPart(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Quantity *int `json:"quantity"`
	}
	if !decodeBody(w, r, &in) || !quantityOK(w, in.Quantity) {
		return
	}
	rep, err := a.store.SetRepairPartQty(r.PathValue("id"), r.PathValue("lineId"), *in.Quantity, r.Header.Get("If-Match"))
	if err != nil {
		repairLineError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) deleteRepairPart(w http.ResponseWriter, r *http.Request) {
	rep, err := a.store.RemoveRepairPart(r.PathValue("id"), r.PathValue("lineId"), r.Header.Get("If-Match"))
	if err != nil {
		repairLineError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) putLabour(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Minutes *int `json:"minutes"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if in.Minutes == nil || *in.Minutes < 0 || *in.Minutes > maxLabourMinutes || *in.Minutes%labourStepMinutes != 0 {
		writeError(w, http.StatusBadRequest, "minutes", "minutes must be a multiple of 15 between 0 and 1440")
		return
	}
	rep, err := a.store.SetLabour(r.PathValue("id"), *in.Minutes, r.Header.Get("If-Match"))
	if err != nil {
		repairLineError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}
