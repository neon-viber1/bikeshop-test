package main

import (
	"log"
	"net/http"
	"os"
)

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "3001"
	}
	store := NewStore()
	SeedStore(store)
	addr := ":" + port
	log.Printf("API listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, newRouter(store)))
}
