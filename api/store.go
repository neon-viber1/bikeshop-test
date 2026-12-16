package main

import (
	"errors"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Repair is a placeholder filled in by a later story.
type Repair struct{ ID string }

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

// Customer is a bike shop customer.
type Customer struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Phone string `json:"phone"`
	Email string `json:"email"`
}

// Bike belongs to a customer.
type Bike struct {
	ID          string `json:"id"`
	CustomerID  string `json:"customerId"`
	Brand       string `json:"brand"`
	Model       string `json:"model"`
	FrameNumber string `json:"frameNumber"`
	Type        string `json:"type"`
}

// BikeWithCustomer is a bike with its owner embedded.
type BikeWithCustomer struct {
	Bike
	Customer Customer `json:"customer"`
}

// BikePage is one page of a bike listing.
type BikePage struct {
	Items    []Bike `json:"items"`
	Total    int    `json:"total"`
	Page     int    `json:"page"`
	PageSize int    `json:"pageSize"`
}

// BikeQuery describes a bike listing request.
type BikeQuery struct {
	Q        string
	Type     string
	Page     int
	PageSize int
	Sort     string
}

var (
	// ErrNotFound is returned when an entity does not exist.
	ErrNotFound = errors.New("not found")
	// ErrConflict is returned when a rule on uniqueness or ownership is violated.
	ErrConflict = errors.New("conflict")
	// ErrUnknownCustomer is returned when a bike refers to a missing customer.
	ErrUnknownCustomer = errors.New("unknown customer")
	// ErrFrameInUse is returned when a frame number is already used.
	ErrFrameInUse = errors.New("frame number already in use")
	// ErrHasBikes is returned when deleting a customer who still has bikes.
	ErrHasBikes = errors.New("customer still has bikes")
)

// Store is the in-memory data store. All access goes through mu.
type Store struct {
	mu        sync.RWMutex
	customers map[string]Customer
	bikes     map[string]Bike
	frames    map[string]string // normalised frame number -> bike id
	nextCust  int
	nextBike  int
	repairs   []Repair
	parts     []Part
	partSeq   int
	history   map[string][]StockChange
}

func NewStore() *Store {
	return &Store{
		customers: map[string]Customer{},
		bikes:     map[string]Bike{},
		frames:    map[string]string{},
		repairs:   []Repair{},
		parts:     []Part{},
		history:   map[string][]StockChange{},
	}
}

func normFrame(f string) string { return strings.ToLower(strings.TrimSpace(f)) }

func (s *Store) CustomerCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.customers)
}

func (s *Store) BikeCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.bikes)
}

func (s *Store) CreateCustomer(c Customer) Customer {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nextCust++
	c.ID = "c" + strconv.Itoa(s.nextCust)
	s.customers[c.ID] = c
	return c
}

func (s *Store) GetCustomer(id string) (Customer, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c, ok := s.customers[id]
	if !ok {
		return Customer{}, ErrNotFound
	}
	return c, nil
}

func (s *Store) ListCustomers() []Customer {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Customer, 0, len(s.customers))
	for _, c := range s.customers {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	return out
}

func (s *Store) UpdateCustomer(id string, c Customer) (Customer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.customers[id]; !ok {
		return Customer{}, ErrNotFound
	}
	c.ID = id
	s.customers[id] = c
	return c, nil
}

func (s *Store) DeleteCustomer(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.customers[id]; !ok {
		return ErrNotFound
	}
	for _, b := range s.bikes {
		if b.CustomerID == id {
			return ErrHasBikes
		}
	}
	delete(s.customers, id)
	return nil
}

func (s *Store) CreateBike(b Bike) (Bike, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.customers[b.CustomerID]; !ok {
		return Bike{}, ErrUnknownCustomer
	}
	key := normFrame(b.FrameNumber)
	if _, used := s.frames[key]; used {
		return Bike{}, ErrFrameInUse
	}
	s.nextBike++
	b.ID = "b" + strconv.Itoa(s.nextBike)
	s.bikes[b.ID] = b
	s.frames[key] = b.ID
	return b, nil
}

func (s *Store) GetBike(id string) (BikeWithCustomer, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	b, ok := s.bikes[id]
	if !ok {
		return BikeWithCustomer{}, ErrNotFound
	}
	return BikeWithCustomer{Bike: b, Customer: s.customers[b.CustomerID]}, nil
}

func (s *Store) UpdateBike(id string, b Bike) (Bike, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.bikes[id]
	if !ok {
		return Bike{}, ErrNotFound
	}
	if _, ok := s.customers[b.CustomerID]; !ok {
		return Bike{}, ErrUnknownCustomer
	}
	key := normFrame(b.FrameNumber)
	if owner, used := s.frames[key]; used && owner != id {
		return Bike{}, ErrFrameInUse
	}
	delete(s.frames, normFrame(old.FrameNumber))
	s.frames[key] = id
	b.ID = id
	s.bikes[id] = b
	return b, nil
}

func (s *Store) DeleteBike(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, ok := s.bikes[id]
	if !ok {
		return ErrNotFound
	}
	delete(s.frames, normFrame(b.FrameNumber))
	delete(s.bikes, id)
	return nil
}

// idLess orders ids like "b2" before "b10".
func idLess(a, b string) bool {
	if len(a) != len(b) {
		return len(a) < len(b)
	}
	return a < b
}

// ListBikes filters, sorts and pages bikes. Page and PageSize must be valid.
func (s *Store) ListBikes(q BikeQuery) BikePage {
	s.mu.RLock()
	defer s.mu.RUnlock()
	needle := strings.ToLower(strings.TrimSpace(q.Q))
	items := make([]Bike, 0, len(s.bikes))
	for _, b := range s.bikes {
		if q.Type != "" && b.Type != q.Type {
			continue
		}
		if needle != "" &&
			!strings.Contains(strings.ToLower(b.Brand), needle) &&
			!strings.Contains(strings.ToLower(b.Model), needle) &&
			!strings.Contains(strings.ToLower(b.FrameNumber), needle) &&
			!strings.Contains(strings.ToLower(s.customers[b.CustomerID].Name), needle) {
			continue
		}
		items = append(items, b)
	}
	desc := strings.HasPrefix(q.Sort, "-")
	field := strings.TrimPrefix(q.Sort, "-")
	key := func(b Bike) string {
		switch field {
		case "brand":
			return strings.ToLower(b.Brand)
		case "customer":
			return strings.ToLower(s.customers[b.CustomerID].Name)
		}
		return ""
	}
	sort.Slice(items, func(i, j int) bool {
		if field != "" {
			ki, kj := key(items[i]), key(items[j])
			if ki != kj {
				if desc {
					return ki > kj
				}
				return ki < kj
			}
		}
		return idLess(items[i].ID, items[j].ID)
	})
	total := len(items)
	start := (q.Page - 1) * q.PageSize
	if start > total {
		start = total
	}
	end := start + q.PageSize
	if end > total {
		end = total
	}
	return BikePage{Items: items[start:end], Total: total, Page: q.Page, PageSize: q.PageSize}
}
