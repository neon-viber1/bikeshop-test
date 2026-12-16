package main

import (
	"encoding/json"
	"net/http"
)

func newRouter() *http.ServeMux {
	return newRouterWithStore(NewSeededStore())
}

func newRouterWithStore(s *Store) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", handleHealth)
	registerPartRoutes(mux, s)
	return mux
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}
