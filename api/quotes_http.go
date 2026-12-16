package main

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"
)

func registerQuoteRoutes(mux *http.ServeMux, a *apiServer) {
	mux.HandleFunc("POST /api/repairs/{id}/quote", a.createQuote)
	mux.HandleFunc("GET /api/repairs/{id}/quote", a.getRepairQuote)
	mux.HandleFunc("GET /api/quotes/{code}", a.getPublicQuote)
	mux.HandleFunc("POST /api/quotes/{code}/decision", a.decideQuote)
}

func quoteError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrQuoteDecided), errors.Is(err, ErrQuoteOutdated), errors.Is(err, ErrQuoteClosed):
		writeError(w, http.StatusConflict, "quote", err.Error())
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "id", "not found")
	default:
		writeStoreError(w, err)
	}
}

func (a *apiServer) createQuote(w http.ResponseWriter, r *http.Request) {
	q, err := a.store.CreateQuote(r.PathValue("id"))
	if err != nil {
		quoteError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, q)
}

func (a *apiServer) getRepairQuote(w http.ResponseWriter, r *http.Request) {
	q, err := a.store.GetRepairQuote(r.PathValue("id"))
	if err != nil {
		quoteError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, q)
}

func (a *apiServer) getPublicQuote(w http.ResponseWriter, r *http.Request) {
	q, err := a.store.GetPublicQuote(r.PathValue("code"))
	if err != nil {
		quoteError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, q)
}

func (a *apiServer) decideQuote(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Decision string `json:"decision"`
		Remark   string `json:"remark"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if in.Decision != "approve" && in.Decision != "decline" {
		writeError(w, http.StatusBadRequest, "decision", "decision must be approve or decline")
		return
	}
	remark := strings.TrimSpace(in.Remark)
	if utf8.RuneCountInString(remark) > maxRemarkLen {
		writeError(w, http.StatusBadRequest, "remark", "remark must be at most 500 characters")
		return
	}
	q, err := a.store.DecideQuote(r.PathValue("code"), in.Decision, remark)
	if err != nil {
		quoteError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, q)
}
