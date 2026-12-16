package main

import "sync"

// Customer, Bike, Repair and Part are placeholders filled in by later stories.
type (
	Customer struct{ ID string }
	Bike     struct{ ID string }
	Repair   struct{ ID string }
	Part     struct{ ID string }
)

// Store is the in-memory data store.
type Store struct {
	mu        sync.RWMutex
	customers []Customer
	bikes     []Bike
	repairs   []Repair
	parts     []Part
}

func NewStore() *Store {
	return &Store{
		customers: []Customer{},
		bikes:     []Bike{},
		repairs:   []Repair{},
		parts:     []Part{},
	}
}

func (s *Store) CustomerCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.customers)
}
