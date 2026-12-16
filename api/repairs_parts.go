package main

import "errors"

const (
	labourStepMinutes = 15
	labourRateCents   = 6000 // per hour
	maxLabourMinutes  = 24 * 60
)

// ErrRepairLocked is returned when parts or labour of a collected or cancelled repair change.
var ErrRepairLocked = errors.New("parts and labour cannot be changed on a collected or cancelled repair")

// ErrLineNotFound is returned for an unknown part line.
var ErrLineNotFound = errors.New("part line not found")

// StockError is ErrInsufficientStock with the part and what is left.
type StockError struct {
	Name      string
	Available int
}

func (e *StockError) Error() string {
	return "not enough stock for " + e.Name + ": " + itoa(e.Available) + " available"
}
func (e *StockError) Unwrap() error { return ErrInsufficientStock }

func labourCents(minutes int) int64 { return int64(minutes/labourStepMinutes) * (labourRateCents / 4) }

// withLines fills parts, labour and totals. The caller holds s.mu.
func (s *Store) withLines(r RepairWithHistory) RepairWithHistory {
	r.Parts = append([]RepairPart{}, s.lines[r.ID]...)
	var parts int64
	for _, l := range r.Parts {
		parts += l.LineTotalCents
	}
	m := s.labour[r.ID]
	r.Labour = Labour{Minutes: m, RateCents: labourRateCents, TotalCents: labourCents(m)}
	r.Totals = Totals{PartsCents: parts, LabourCents: r.Labour.TotalCents, TotalCents: parts + r.Labour.TotalCents}
	r.Plan = s.planOfLocked(r.ID)
	if q := s.quotes[s.latestQuote[r.ID]]; q != nil {
		qi := s.quoteInfo(q)
		r.Quote = &qi
	}
	return r
}

// editableRepair returns the repair when its parts and labour may change. The caller holds s.mu.
// The If-Match check comes before the lock check, so a stale or missing precondition
// is reported first and nothing is changed.
func (s *Store) editableRepair(id, ifMatch string) (Repair, error) {
	r, ok := s.repairs[id]
	if !ok {
		return Repair{}, ErrNotFound
	}
	if err := s.checkIfMatchLocked(id, r, ifMatch); err != nil {
		return r, err
	}
	if r.Status == StatusCollected || r.Status == StatusCancelled {
		return r, ErrRepairLocked
	}
	return r, nil
}

// reserve takes delta (may be negative to release) from stock, or fails with a StockError.
func (s *Store) reserve(partID string, delta int, number string) error {
	_, err := s.adjustStockLocked(partID, -delta, number)
	if errors.Is(err, ErrInsufficientStock) {
		i := s.indexOf(partID)
		return &StockError{Name: s.parts[i].Name, Available: s.parts[i].Stock}
	}
	return err
}

// bumpVersionLocked changes the repair's ETag without touching anything else.
func (s *Store) bumpVersionLocked(id string) {
	r := s.repairs[id]
	r.Version++
	s.repairs[id] = r
}

func (s *Store) afterChange(id string) RepairWithHistory {
	r := s.repairs[id]
	r.UpdatedAt = s.now()
	r.Version++
	s.repairs[id] = r
	return s.withLines(RepairWithHistory{Repair: r, History: append([]StatusChange{}, s.histories[id]...)})
}

// AddRepairPart reserves qty of a part for the repair; an existing line of the same part grows.
func (s *Store) AddRepairPart(repairID, partID string, qty int, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, err := s.editableRepair(repairID, ifMatch)
	if err != nil {
		return RepairWithHistory{}, err
	}
	i := s.indexOf(partID)
	if i < 0 {
		return RepairWithHistory{}, ErrPartNotFound
	}
	if err := s.reserve(partID, qty, r.Number); err != nil {
		return RepairWithHistory{}, err
	}
	p := s.parts[i]
	lines := s.lines[repairID]
	found := false
	for k := range lines {
		if lines[k].PartID == partID {
			lines[k].Quantity += qty
			lines[k].LineTotalCents = lines[k].UnitPriceCents * int64(lines[k].Quantity)
			found = true
		}
	}
	if !found {
		s.lineSeq++
		lines = append(lines, RepairPart{ID: "line-" + itoa(s.lineSeq), PartID: p.ID, SKU: p.SKU, Name: p.Name,
			UnitPriceCents: p.PriceCents, Quantity: qty, LineTotalCents: p.PriceCents * int64(qty)})
	}
	s.lines[repairID] = lines
	return s.afterChange(repairID), nil
}

// SetRepairPartQty changes a line's quantity, reserving or releasing the difference.
func (s *Store) SetRepairPartQty(repairID, lineID string, qty int, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, err := s.editableRepair(repairID, ifMatch)
	if err != nil {
		return RepairWithHistory{}, err
	}
	lines := s.lines[repairID]
	for k := range lines {
		if lines[k].ID != lineID {
			continue
		}
		if d := qty - lines[k].Quantity; d != 0 {
			if err := s.reserve(lines[k].PartID, d, r.Number); err != nil && !(d < 0 && errors.Is(err, ErrPartNotFound)) {
				return RepairWithHistory{}, err
			}
		}
		lines[k].Quantity = qty
		lines[k].LineTotalCents = lines[k].UnitPriceCents * int64(qty)
		return s.afterChange(repairID), nil
	}
	return RepairWithHistory{}, ErrLineNotFound
}

// RemoveRepairPart deletes a line and puts its quantity back in stock.
func (s *Store) RemoveRepairPart(repairID, lineID string, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, err := s.editableRepair(repairID, ifMatch)
	if err != nil {
		return RepairWithHistory{}, err
	}
	lines := s.lines[repairID]
	for k := range lines {
		if lines[k].ID != lineID {
			continue
		}
		if err := s.reserve(lines[k].PartID, -lines[k].Quantity, r.Number); err != nil && !errors.Is(err, ErrPartNotFound) {
			return RepairWithHistory{}, err
		}
		s.lines[repairID] = append(lines[:k:k], lines[k+1:]...)
		return s.afterChange(repairID), nil
	}
	return RepairWithHistory{}, ErrLineNotFound
}

// SetLabour sets the booked minutes; the caller validates the 15 minute steps.
func (s *Store) SetLabour(repairID string, minutes int, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.editableRepair(repairID, ifMatch); err != nil {
		return RepairWithHistory{}, err
	}
	s.labour[repairID] = minutes
	return s.afterChange(repairID), nil
}
