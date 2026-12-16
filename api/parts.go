package main

import (
	"errors"
	"strings"
	"time"
)

var (
	ErrPartNotFound      = errors.New("part not found")
	ErrSKUConflict       = errors.New("sku already exists")
	ErrInsufficientStock = errors.New("insufficient stock")
)

func (s *Store) indexOf(id string) int {
	for i := range s.parts {
		if s.parts[i].ID == id {
			return i
		}
	}
	return -1
}

func (s *Store) skuTaken(sku, exceptID string) bool {
	for _, p := range s.parts {
		if p.ID != exceptID && strings.EqualFold(p.SKU, sku) {
			return true
		}
	}
	return false
}

// ListParts returns parts matching q (sku or name, case-insensitive) and,
// when lowStock is set, only those with stock at or below their minimum.
func (s *Store) ListParts(q string, lowStock bool) []Part {
	q = strings.ToLower(strings.TrimSpace(q))
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Part{}
	for _, p := range s.parts {
		if q != "" && !strings.Contains(strings.ToLower(p.SKU), q) && !strings.Contains(strings.ToLower(p.Name), q) {
			continue
		}
		if lowStock && p.Stock > p.MinimumStock {
			continue
		}
		out = append(out, p)
	}
	return out
}

func (s *Store) GetPart(id string) (Part, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	i := s.indexOf(id)
	if i < 0 {
		return Part{}, ErrPartNotFound
	}
	return s.parts[i], nil
}

// CreatePart assigns a new id; any id on p is ignored.
func (s *Store) CreatePart(p Part) (Part, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.skuTaken(p.SKU, "") {
		return Part{}, ErrSKUConflict
	}
	s.partSeq++
	p.ID = "part-" + itoa(s.partSeq)
	s.parts = append(s.parts, p)
	return p, nil
}

// UpdatePart replaces the part's fields. Stock is only changed when stock is
// non-nil and differs from the current amount; that records a history entry
// with reason "manual edit". A nil stock keeps the current amount.
func (s *Store) UpdatePart(id string, p Part, stock *int) (Part, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.indexOf(id)
	if i < 0 {
		return Part{}, ErrPartNotFound
	}
	if s.skuTaken(p.SKU, id) {
		return Part{}, ErrSKUConflict
	}
	p.ID = id
	p.Stock = s.parts[i].Stock
	if stock != nil {
		p.Stock = *stock
	}
	if d := p.Stock - s.parts[i].Stock; d != 0 {
		s.history[id] = append(s.history[id], StockChange{Delta: d, Reason: "manual edit", At: time.Now().UTC(), StockAfter: p.Stock})
	}
	s.parts[i] = p
	return p, nil
}

func (s *Store) DeletePart(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.indexOf(id)
	if i < 0 {
		return ErrPartNotFound
	}
	s.parts = append(s.parts[:i], s.parts[i+1:]...)
	delete(s.history, id)
	return nil
}

// AdjustStock atomically applies delta and records the change. A result below
// zero returns ErrInsufficientStock and changes nothing.
func (s *Store) AdjustStock(id string, delta int, reason string) (Part, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.adjustStockLocked(id, delta, reason)
}

// adjustStockLocked is AdjustStock for callers that already hold s.mu.
func (s *Store) adjustStockLocked(id string, delta int, reason string) (Part, error) {
	i := s.indexOf(id)
	if i < 0 {
		return Part{}, ErrPartNotFound
	}
	next := s.parts[i].Stock + delta
	if next < 0 {
		return Part{}, ErrInsufficientStock
	}
	s.parts[i].Stock = next
	s.history[id] = append(s.history[id], StockChange{Delta: delta, Reason: reason, At: time.Now().UTC(), StockAfter: next})
	return s.parts[i], nil
}

// StockHistory returns the part's changes, newest first.
func (s *Store) StockHistory(id string) ([]StockChange, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.indexOf(id) < 0 {
		return nil, ErrPartNotFound
	}
	h := s.history[id]
	out := make([]StockChange, len(h))
	for i, c := range h {
		out[len(h)-1-i] = c
	}
	return out, nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for ; n > 0; n /= 10 {
		b = append([]byte{byte('0' + n%10)}, b...)
	}
	return string(b)
}
