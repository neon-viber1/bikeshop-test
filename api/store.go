package main

import (
	"sync"
	"time"
)

// Customer, Bike, Repair and Part are placeholders filled in by later stories.
type (
	Customer struct{ ID string }
	Bike     struct{ ID string }
	Repair   struct{ ID string }
)

// Part is a stocked item. Money is stored as whole cents.
type Part struct {
	ID           string `json:"id"`
	SKU          string `json:"sku"`
	Name         string `json:"name"`
	PriceCents   int64  `json:"priceCents"`
	Stock        int    `json:"stock"`
	MinimumStock int    `json:"minimumStock"`
}

// StockChange is one entry of a part's stock history.
type StockChange struct {
	Delta      int       `json:"delta"`
	Reason     string    `json:"reason"`
	At         time.Time `json:"at"`
	StockAfter int       `json:"stockAfter"`
}

// Store is the in-memory data store.
type Store struct {
	mu        sync.RWMutex
	customers []Customer
	bikes     []Bike
	repairs   []Repair
	parts     []Part
	partSeq   int
	history   map[string][]StockChange
}

func NewStore() *Store {
	return &Store{
		customers: []Customer{},
		bikes:     []Bike{},
		repairs:   []Repair{},
		parts:     []Part{},
		history:   map[string][]StockChange{},
	}
}

func (s *Store) CustomerCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.customers)
}
