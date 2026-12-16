package main

import (
	"errors"
	"net/http"
	"strings"
)

func registerPlanningRoutes(mux *http.ServeMux, a *apiServer) {
	mux.HandleFunc("GET /api/planning", a.getPlanning)
	mux.HandleFunc("PUT /api/repairs/{id}/plan", a.putPlan)
	mux.HandleFunc("DELETE /api/repairs/{id}/plan", a.deletePlan)
	mux.HandleFunc("PATCH /api/repairs/{id}/urgent", a.patchUrgent)
}

func planningError(w http.ResponseWriter, err error) {
	var pe *PlanError
	var ie *InvalidPlanError
	var stale *StaleError
	switch {
	case errors.As(err, &stale):
		w.Header().Set("ETag", stale.Current.ETag())
		writeJSON(w, http.StatusPreconditionFailed, stale.Current)
	case errors.Is(err, ErrPreconditionRequired):
		writeError(w, http.StatusPreconditionRequired, "If-Match", "If-Match header is required")
	case errors.As(err, &pe):
		writeError(w, http.StatusConflict, pe.Field, pe.Message)
	case errors.As(err, &ie):
		writeError(w, http.StatusBadRequest, ie.Field, ie.Message)
	default:
		writeStoreError(w, err)
	}
}

func (a *apiServer) getPlanning(w http.ResponseWriter, r *http.Request) {
	day := today(a.store.now())
	if v := r.URL.Query().Get("week"); v != "" {
		d, err := parseDate(v)
		if err != nil {
			writeError(w, http.StatusBadRequest, "week", "week must be a date in the form YYYY-MM-DD")
			return
		}
		day = d
	}
	writeJSON(w, http.StatusOK, a.store.Planning(weekStart(day)))
}

func (a *apiServer) putPlan(w http.ResponseWriter, r *http.Request) {
	var in struct {
		MechanicID string   `json:"mechanicId"`
		Date       string   `json:"date"`
		Hours      *float64 `json:"hours"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	switch {
	case strings.TrimSpace(in.MechanicID) == "":
		writeError(w, http.StatusBadRequest, "mechanicId", "mechanicId is required")
		return
	case strings.TrimSpace(in.Date) == "":
		writeError(w, http.StatusBadRequest, "date", "date is required")
		return
	case in.Hours == nil:
		writeError(w, http.StatusBadRequest, "hours", "hours is required")
		return
	}
	rep, err := a.store.PlanRepair(r.PathValue("id"), strings.TrimSpace(in.MechanicID), strings.TrimSpace(in.Date), *in.Hours, r.Header.Get("If-Match"))
	if err != nil {
		planningError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) deletePlan(w http.ResponseWriter, r *http.Request) {
	rep, err := a.store.UnplanRepair(r.PathValue("id"), r.Header.Get("If-Match"))
	if err != nil {
		planningError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) patchUrgent(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Urgent *bool `json:"urgent"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if in.Urgent == nil {
		writeError(w, http.StatusBadRequest, "urgent", "urgent must be true or false")
		return
	}
	rep, err := a.store.SetUrgent(r.PathValue("id"), *in.Urgent, r.Header.Get("If-Match"))
	if err != nil {
		planningError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}
