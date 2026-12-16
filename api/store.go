package main

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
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

// Repair is a repair order for a bike.
type Repair struct {
	ID          string `json:"id"`
	Number      string `json:"number"`
	BikeID      string `json:"bikeId"`
	Description string `json:"description"`
	Status      string `json:"status"`
	MechanicID  string `json:"mechanicId"`
	// Urgent repairs are always accepted on an open planning day, also above 8 hours.
	Urgent    bool      `json:"urgent"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	// Version counts the changes made to the repair and backs its ETag. It is
	// not part of the JSON shape. Every change to a repair must go through a
	// Store method that checks the caller's If-Match against it and bumps it
	// under the store lock.
	Version int `json:"-"`
}

// repairETag returns the strong entity tag for a repair version.
func repairETag(v int) string { return `"` + strconv.Itoa(v) + `"` }

// ETag returns the entity tag of the current state of the repair.
func (r Repair) ETag() string { return repairETag(r.Version) }

// ErrPreconditionRequired is returned when a change comes without If-Match.
var ErrPreconditionRequired = errors.New("If-Match header is required")

// StaleError is returned when If-Match does not match the current repair.
type StaleError struct{ Current RepairWithHistory }

func (e *StaleError) Error() string { return "repair was changed by someone else" }

// ifMatchHeader reports whether the If-Match header value matches the version.
// Only strong comparison applies: weak tags never match; "*" matches any
// existing repair.
func ifMatchHeader(header string, version int) bool {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if part == "*" || part == repairETag(version) {
			return true
		}
	}
	return false
}

// StatusChange records one status change of a repair.
type StatusChange struct {
	From string    `json:"from"`
	To   string    `json:"to"`
	At   time.Time `json:"at"`
}

// RepairWithHistory is a repair with its status history.
type RepairWithHistory struct {
	Repair
	History []StatusChange `json:"history"`
	Parts   []RepairPart   `json:"parts"`
	Labour  Labour         `json:"labour"`
	Totals  Totals         `json:"totals"`
	// Quote is the repair's latest quote, or null.
	Quote *QuoteInfo `json:"quote"`
	// Plan is the repair's planning (mechanic, day, hours), or null.
	Plan *Plan `json:"plan"`
}

// RepairPart is a part line on a repair. The unit price is the part's price
// when the line was first added.
type RepairPart struct {
	ID             string `json:"id"`
	PartID         string `json:"partId"`
	SKU            string `json:"sku"`
	Name           string `json:"name"`
	UnitPriceCents int64  `json:"unitPriceCents"`
	Quantity       int    `json:"quantity"`
	LineTotalCents int64  `json:"lineTotalCents"`
}

// Labour is the booked workshop time of a repair.
type Labour struct {
	Minutes    int   `json:"minutes"`
	RateCents  int64 `json:"rateCents"`
	TotalCents int64 `json:"totalCents"`
}

// Totals is the running total of a repair in whole cents.
type Totals struct {
	PartsCents  int64 `json:"partsCents"`
	LabourCents int64 `json:"labourCents"`
	TotalCents  int64 `json:"totalCents"`
}

// RepairQuery describes a repair listing request.
type RepairQuery struct {
	Statuses   []string
	MechanicID string
	BikeID     string
}

// Mechanic works on repairs.
type Mechanic struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

const (
	StatusReceived        = "received"
	StatusDiagnosed       = "diagnosed"
	StatusWaitingForParts = "waiting_for_parts"
	StatusInRepair        = "in_repair"
	StatusReady           = "ready"
	StatusCollected       = "collected"
	StatusCancelled       = "cancelled"
)

var repairStatuses = []string{StatusReceived, StatusDiagnosed, StatusWaitingForParts, StatusInRepair,
	StatusReady, StatusCollected, StatusCancelled}

// nextStatuses lists the allowed next statuses; cancelled is added by allowedNext.
var nextStatuses = map[string][]string{
	StatusReceived:        {StatusDiagnosed},
	StatusDiagnosed:       {StatusWaitingForParts, StatusInRepair},
	StatusWaitingForParts: {StatusInRepair},
	StatusInRepair:        {StatusWaitingForParts, StatusReady},
	StatusReady:           {StatusCollected},
}

// allowedNext returns the statuses a repair in status may move to. It is never nil.
func allowedNext(status string) []string {
	out := []string{}
	if status == StatusCollected || status == StatusCancelled || !contains(repairStatuses, status) {
		return out
	}
	out = append(out, nextStatuses[status]...)
	return append(out, StatusCancelled)
}

// TransitionError is returned when a status change is not allowed.
type TransitionError struct {
	From, To string
	Allowed  []string
}

func (e *TransitionError) Error() string {
	return fmt.Sprintf("cannot change status from %s to %s", e.From, e.To)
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
	Q          string
	CustomerID string
	Type       string
	Page       int
	PageSize   int
	Sort       string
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
	// ErrUnknownBike is returned when a repair refers to a missing bike.
	ErrUnknownBike = errors.New("unknown bike")
	// ErrUnknownMechanic is returned when a repair refers to a missing mechanic.
	ErrUnknownMechanic = errors.New("unknown mechanic")
)

// Store is the in-memory data store. All access goes through mu.
type Store struct {
	mu          sync.RWMutex
	customers   map[string]Customer
	bikes       map[string]Bike
	frames      map[string]string // normalised frame number -> bike id
	nextCust    int
	nextBike    int
	repairs     map[string]Repair
	histories   map[string][]StatusChange
	mechanics   map[string]Mechanic
	nextRepr    int
	parts       []Part
	partSeq     int
	lines       map[string][]RepairPart
	labour      map[string]int
	lineSeq     int
	history     map[string][]StockChange
	quotes      map[string]*Quote
	quoteCodes  map[string]string // secret code -> quote id
	latestQuote map[string]string // repair id -> quote id
	quoteSeq    int
	plans       map[string]Plan // repair id -> plan
	now         func() time.Time
}

func NewStore() *Store {
	return &Store{
		customers:   map[string]Customer{},
		bikes:       map[string]Bike{},
		frames:      map[string]string{},
		repairs:     map[string]Repair{},
		histories:   map[string][]StatusChange{},
		mechanics:   map[string]Mechanic{},
		parts:       []Part{},
		lines:       map[string][]RepairPart{},
		labour:      map[string]int{},
		history:     map[string][]StockChange{},
		quotes:      map[string]*Quote{},
		quoteCodes:  map[string]string{},
		latestQuote: map[string]string{},
		plans:       map[string]Plan{},
		now:         time.Now,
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
		if q.CustomerID != "" && b.CustomerID != q.CustomerID {
			continue
		}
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

func (s *Store) RepairCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.repairs)
}

// addMechanic stores a mechanic under a fixed id.
func (s *Store) addMechanic(m Mechanic) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.mechanics[m.ID] = m
}

func (s *Store) ListMechanics() []Mechanic {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Mechanic, 0, len(s.mechanics))
	for _, m := range s.mechanics {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	return out
}

// CreateRepair stores a new repair in status received.
func (s *Store) CreateRepair(r Repair) (Repair, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.bikes[r.BikeID]; !ok {
		return Repair{}, ErrUnknownBike
	}
	if r.MechanicID != "" {
		if _, ok := s.mechanics[r.MechanicID]; !ok {
			return Repair{}, ErrUnknownMechanic
		}
	}
	s.nextRepr++
	r.ID = "r" + strconv.Itoa(s.nextRepr)
	r.Number = fmt.Sprintf("R-%04d", s.nextRepr)
	r.Status = StatusReceived
	r.CreatedAt = s.now()
	r.UpdatedAt = r.CreatedAt
	r.Version = 1
	s.repairs[r.ID] = r
	s.histories[r.ID] = []StatusChange{}
	return r, nil
}

// UpdateRepairStatus moves a repair along the allowed transitions and records the change.
// ifMatch is the If-Match header value and must be non-empty; the check and the
// change happen under one lock, and a refused request changes nothing.
func (s *Store) UpdateRepairStatus(id, to, ifMatch string) (Repair, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.repairs[id]
	if !ok {
		return Repair{}, ErrNotFound
	}
	if err := s.checkIfMatchLocked(id, r, ifMatch); err != nil {
		return r, err
	}
	return s.transitionLocked(id, r, to)
}

// checkIfMatchLocked returns ErrPreconditionRequired when ifMatch is empty and a
// StaleError carrying the current repair when it does not match. The caller holds s.mu.
func (s *Store) checkIfMatchLocked(id string, r Repair, ifMatch string) error {
	if strings.TrimSpace(ifMatch) == "" {
		return ErrPreconditionRequired
	}
	if !ifMatchHeader(ifMatch, r.Version) {
		h := append([]StatusChange{}, s.histories[id]...)
		return &StaleError{Current: s.withLines(RepairWithHistory{Repair: r, History: h})}
	}
	return nil
}

// transitionLocked applies a status transition; the caller holds s.mu.
func (s *Store) transitionLocked(id string, r Repair, to string) (Repair, error) {
	allowed := allowedNext(r.Status)
	if !contains(allowed, to) {
		return r, &TransitionError{From: r.Status, To: to, Allowed: allowed}
	}
	if to == StatusInRepair {
		// checked here only: a repair already in_repair stays there when its total rises later
		if total := s.repairTotalInclVAT(id); total > approvalThresholdCents && !s.approvedLocked(id) {
			return r, &ApprovalRequiredError{TotalInclVAT: total}
		}
	}
	at := s.now()
	if to == StatusCancelled {
		// a cancelled repair cannot change status again, so this runs once
		for _, l := range s.lines[id] {
			if _, err := s.adjustStockLocked(l.PartID, l.Quantity, r.Number); err != nil && !errors.Is(err, ErrPartNotFound) {
				return Repair{}, err
			}
		}
	}
	s.histories[id] = append(s.histories[id], StatusChange{From: r.Status, To: to, At: at})
	r.Status = to
	r.UpdatedAt = at
	r.Version++
	s.repairs[id] = r
	return r, nil
}

func (s *Store) GetRepair(id string) (RepairWithHistory, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r, ok := s.repairs[id]
	if !ok {
		return RepairWithHistory{}, ErrNotFound
	}
	h := append([]StatusChange{}, s.histories[id]...)
	return s.withLines(RepairWithHistory{Repair: r, History: h}), nil
}

// ListRepairs filters repairs and returns them newest first.
func (s *Store) ListRepairs(q RepairQuery) []Repair {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Repair{}
	for _, r := range s.repairs {
		if len(q.Statuses) > 0 && !contains(q.Statuses, r.Status) {
			continue
		}
		if q.MechanicID != "" && r.MechanicID != q.MechanicID {
			continue
		}
		if q.BikeID != "" && r.BikeID != q.BikeID {
			continue
		}
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.After(out[j].CreatedAt)
		}
		return idLess(out[j].ID, out[i].ID)
	})
	return out
}
