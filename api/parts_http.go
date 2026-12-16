package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func storeError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, ErrSKUConflict), errors.Is(err, ErrInsufficientStock):
		writeError(w, http.StatusConflict, err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func decodeBody(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 1<<20))
	if err := dec.Decode(v); err != nil {
		return errors.New("invalid JSON body")
	}
	return nil
}

// partInput is the writable part of a Part; money must be a JSON integer.
type partInput struct {
	SKU          string `json:"sku"`
	Name         string `json:"name"`
	PriceCents   int64  `json:"priceCents"`
	Stock        *int   `json:"stock"`
	MinimumStock int    `json:"minimumStock"`
}

// readPart returns the part and the stock as sent; stock is nil when omitted.
func readPart(r *http.Request) (Part, *int, error) {
	var in partInput
	if err := decodeBody(r, &in); err != nil {
		return Part{}, nil, err
	}
	p := Part{SKU: strings.TrimSpace(in.SKU), Name: strings.TrimSpace(in.Name), PriceCents: in.PriceCents, MinimumStock: in.MinimumStock}
	if in.Stock != nil {
		p.Stock = *in.Stock
	}
	switch {
	case p.SKU == "":
		return p, nil, errors.New("sku is required")
	case p.Name == "":
		return p, nil, errors.New("name is required")
	case p.PriceCents < 0:
		return p, nil, errors.New("priceCents must not be negative")
	case p.Stock < 0:
		return p, nil, errors.New("stock must not be negative")
	case p.MinimumStock < 0:
		return p, nil, errors.New("minimumStock must not be negative")
	}
	return p, in.Stock, nil
}

func registerPartRoutes(mux *http.ServeMux, s *Store) {
	mux.HandleFunc("GET /api/parts", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		writeJSON(w, http.StatusOK, s.ListParts(q.Get("q"), q.Get("lowStock") == "true"))
	})
	mux.HandleFunc("POST /api/parts", func(w http.ResponseWriter, r *http.Request) {
		p, _, err := readPart(r)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		created, err := s.CreatePart(p)
		if err != nil {
			storeError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, created)
	})
	mux.HandleFunc("GET /api/parts/{id}", func(w http.ResponseWriter, r *http.Request) {
		p, err := s.GetPart(r.PathValue("id"))
		if err != nil {
			storeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, p)
	})
	mux.HandleFunc("PUT /api/parts/{id}", func(w http.ResponseWriter, r *http.Request) {
		p, stock, err := readPart(r)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		updated, err := s.UpdatePart(r.PathValue("id"), p, stock)
		if err != nil {
			storeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	})
	mux.HandleFunc("DELETE /api/parts/{id}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.DeletePart(r.PathValue("id")); err != nil {
			storeError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/parts/{id}/stock", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Delta  int    `json:"delta"`
			Reason string `json:"reason"`
		}
		if err := decodeBody(r, &in); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		reason := strings.TrimSpace(in.Reason)
		if in.Delta == 0 {
			writeError(w, http.StatusBadRequest, "delta must be a non-zero integer")
			return
		}
		if reason == "" {
			writeError(w, http.StatusBadRequest, "reason is required")
			return
		}
		p, err := s.AdjustStock(r.PathValue("id"), in.Delta, reason)
		if err != nil {
			storeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, p)
	})
	mux.HandleFunc("GET /api/parts/{id}/stock-history", func(w http.ResponseWriter, r *http.Request) {
		h, err := s.StockHistory(r.PathValue("id"))
		if err != nil {
			storeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, h)
	})
}
