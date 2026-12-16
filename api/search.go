package main

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

const (
	defaultSearchLimit = 8
	maxSearchLimit     = 20
	minPhoneDigits     = 3
)

// RepairHit is a repair with its bike and owner, for search results.
type RepairHit struct {
	Repair
	Bike     Bike     `json:"bike"`
	Customer Customer `json:"customer"`
}

// SearchResult groups the matches of a global search.
type SearchResult struct {
	Customers      []Customer         `json:"customers"`
	Bikes          []BikeWithCustomer `json:"bikes"`
	Repairs        []RepairHit        `json:"repairs"`
	CustomersTotal int                `json:"customersTotal"`
	BikesTotal     int                `json:"bikesTotal"`
	RepairsTotal   int                `json:"repairsTotal"`
}

func digitsOnly(s string) string {
	var b strings.Builder
	for _, r := range s {
		if unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// Search finds customers, bikes and repairs matching q (case-insensitive substring).
// Phones also match on digits only when the query has at least 3 digits.
func (s *Store) Search(q string, limit int) SearchResult {
	res := SearchResult{Customers: []Customer{}, Bikes: []BikeWithCustomer{}, Repairs: []RepairHit{}}
	needle := strings.ToLower(strings.TrimSpace(q))
	if needle == "" {
		return res
	}
	// Only a phone-like query (digits, spaces and phone punctuation) is compared by digits.
	qDigits := ""
	if strings.Trim(needle, "0123456789 +-().") == "" {
		if d := digitsOnly(needle); len(d) >= minPhoneDigits {
			qDigits = d
		}
	}
	has := func(v string) bool { return strings.Contains(strings.ToLower(v), needle) }

	s.mu.RLock()
	defer s.mu.RUnlock()

	var custs []Customer
	for _, c := range s.customers {
		if has(c.Name) || has(c.Phone) || has(c.Email) ||
			(qDigits != "" && strings.Contains(digitsOnly(c.Phone), qDigits)) {
			custs = append(custs, c)
		}
	}
	sort.Slice(custs, func(i, j int) bool {
		a, b := strings.ToLower(custs[i].Name), strings.ToLower(custs[j].Name)
		if a != b {
			return a < b
		}
		return idLess(custs[i].ID, custs[j].ID)
	})

	bikeMatches := func(b Bike) bool {
		return has(b.Brand) || has(b.Model) || has(b.FrameNumber) || has(s.customers[b.CustomerID].Name)
	}
	var bikes []Bike
	for _, b := range s.bikes {
		if bikeMatches(b) {
			bikes = append(bikes, b)
		}
	}
	sort.Slice(bikes, func(i, j int) bool { return idLess(bikes[i].ID, bikes[j].ID) })

	var reps []Repair
	for _, r := range s.repairs {
		b := s.bikes[r.BikeID]
		if has(r.Number) || has(r.Description) || has(r.Status) || bikeMatches(b) {
			reps = append(reps, r)
		}
	}
	sort.Slice(reps, func(i, j int) bool {
		if !reps[i].CreatedAt.Equal(reps[j].CreatedAt) {
			return reps[i].CreatedAt.After(reps[j].CreatedAt)
		}
		return idLess(reps[j].ID, reps[i].ID)
	})

	res.CustomersTotal, res.BikesTotal, res.RepairsTotal = len(custs), len(bikes), len(reps)
	for i, c := range custs {
		if i >= limit {
			break
		}
		res.Customers = append(res.Customers, c)
	}
	for i, b := range bikes {
		if i >= limit {
			break
		}
		res.Bikes = append(res.Bikes, BikeWithCustomer{Bike: b, Customer: s.customers[b.CustomerID]})
	}
	for i, r := range reps {
		if i >= limit {
			break
		}
		b := s.bikes[r.BikeID]
		res.Repairs = append(res.Repairs, RepairHit{Repair: r, Bike: b, Customer: s.customers[b.CustomerID]})
	}
	return res
}

func (a *apiServer) search(w http.ResponseWriter, r *http.Request) {
	limit := defaultSearchLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxSearchLimit {
			writeError(w, http.StatusBadRequest, "limit", "limit must be an integer from 1 to 20")
			return
		}
		limit = n
	}
	writeJSON(w, http.StatusOK, a.store.Search(r.URL.Query().Get("q"), limit))
}
