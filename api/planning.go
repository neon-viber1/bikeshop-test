package main

import (
	"fmt"
	"sort"
	"time"
)

// dayCapacityMinutes is what a mechanic can be planned for on one day (8 hours).
const dayCapacityMinutes = 8 * 60

// Plan puts a repair on a mechanic's day for an estimated duration.
type Plan struct {
	RepairID   string  `json:"repairId"`
	MechanicID string  `json:"mechanicId"`
	Date       string  `json:"date"`
	Hours      float64 `json:"hours"`
	minutes    int
}

// PlanError is a planning rule refusal (HTTP 409) naming the field.
type PlanError struct {
	Field   string
	Message string
}

func (e *PlanError) Error() string { return e.Message }

// InvalidPlanError is a validation failure of the plan input (HTTP 400).
type InvalidPlanError struct {
	Field   string
	Message string
}

func (e *InvalidPlanError) Error() string { return e.Message }

func fmtHours(minutes int) string {
	h := float64(minutes) / 60
	return fmt.Sprintf("%g", h)
}

// hoursToMinutes converts hours in steps of a quarter hour to minutes.
func hoursToMinutes(h float64) (int, bool) {
	m := h * 60
	r := float64(int(m + 0.5))
	if m < 0.5 || h > 24 || m-r > 1e-6 || r-m > 1e-6 || int(r)%15 != 0 {
		return 0, false
	}
	return int(r), true
}

// plannedLocked reports whether the plan still counts: the plans of collected
// and cancelled repairs are kept on the repair but do not use the mechanic's day.
func (s *Store) plannedLocked(id string) bool {
	st := s.repairs[id].Status
	return st != StatusCollected && st != StatusCancelled
}

func (s *Store) plannedMinutesLocked(mechanicID, date, exceptRepair string) int {
	total := 0
	for id, p := range s.plans {
		if id != exceptRepair && s.plannedLocked(id) && p.MechanicID == mechanicID && p.Date == date {
			total += p.minutes
		}
	}
	return total
}

func (s *Store) planOfLocked(id string) *Plan {
	p, ok := s.plans[id]
	if !ok {
		return nil
	}
	p.Hours = float64(p.minutes) / 60
	return &p
}

// PlanRepair plans a repair on a mechanic and an open day. A non-urgent repair
// may not bring the mechanic's day above 8 hours; an urgent one is always
// accepted on an open day. The mechanic becomes the repair's mechanic. A repair
// has one plan; planning again replaces it. Checks run in the order 404, 400,
// 428/412, 409 and a refused request changes nothing.
func (s *Store) PlanRepair(repairID, mechanicID, date string, hours float64, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.repairs[repairID]
	if !ok {
		return RepairWithHistory{}, ErrNotFound
	}
	if _, ok := s.mechanics[mechanicID]; !ok {
		return RepairWithHistory{}, ErrUnknownMechanic
	}
	day, err := parseDate(date)
	if err != nil {
		return RepairWithHistory{}, &InvalidPlanError{"date", err.Error()}
	}
	minutes, ok := hoursToMinutes(hours)
	if !ok {
		return RepairWithHistory{}, &InvalidPlanError{"hours", "hours must be between 0.25 and 24, in steps of 0.25"}
	}
	if err := s.checkIfMatchLocked(repairID, r, ifMatch); err != nil {
		return RepairWithHistory{}, err
	}
	if r.Status == StatusCollected || r.Status == StatusCancelled {
		return RepairWithHistory{}, &PlanError{"status", fmt.Sprintf("%s is %s and cannot be planned", r.Number, r.Status)}
	}
	if reason := closedReason(day); reason != "" {
		return RepairWithHistory{}, &PlanError{"date", fmt.Sprintf("The workshop is closed on %s (%s). Nothing can be planned on a closed day, also not an urgent repair.", date, reason)}
	}
	if !r.Urgent {
		planned := s.plannedMinutesLocked(mechanicID, date, repairID)
		if planned+minutes > dayCapacityMinutes {
			free := dayCapacityMinutes - planned
			if free < 0 {
				free = 0
			}
			return RepairWithHistory{}, &PlanError{"hours", fmt.Sprintf("Not enough room on %s: %s h already planned of 8 h, %s h free. Only an urgent repair can go above 8 hours.", date, fmtHours(planned), fmtHours(free))}
		}
	}
	s.plans[repairID] = Plan{RepairID: repairID, MechanicID: mechanicID, Date: date, minutes: minutes}
	r.MechanicID = mechanicID
	return s.afterPlanLocked(r), nil
}

// UnplanRepair removes the plan of a repair; the mechanic stays assigned.
func (s *Store) UnplanRepair(repairID, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.repairs[repairID]
	if !ok {
		return RepairWithHistory{}, ErrNotFound
	}
	if err := s.checkIfMatchLocked(repairID, r, ifMatch); err != nil {
		return RepairWithHistory{}, err
	}
	if _, ok := s.plans[repairID]; !ok {
		return RepairWithHistory{}, ErrNotFound
	}
	delete(s.plans, repairID)
	return s.afterPlanLocked(r), nil
}

func (s *Store) afterPlanLocked(r Repair) RepairWithHistory {
	r.UpdatedAt = s.now()
	r.Version++
	s.repairs[r.ID] = r
	return s.withLines(RepairWithHistory{Repair: r, History: append([]StatusChange{}, s.histories[r.ID]...)})
}

// SetUrgent changes the urgent flag of a repair. Existing planning stays.
func (s *Store) SetUrgent(repairID string, urgent bool, ifMatch string) (RepairWithHistory, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.repairs[repairID]
	if !ok {
		return RepairWithHistory{}, ErrNotFound
	}
	if err := s.checkIfMatchLocked(repairID, r, ifMatch); err != nil {
		return RepairWithHistory{}, err
	}
	r.Urgent = urgent
	return s.afterPlanLocked(r), nil
}

// PlanEntry is one planned repair on a mechanic's day.
type PlanEntry struct {
	RepairID string  `json:"repairId"`
	Number   string  `json:"number"`
	Hours    float64 `json:"hours"`
	Urgent   bool    `json:"urgent"`
}

// PlanningDay is a calendar day of the planning week.
type PlanningDay struct {
	Date         string `json:"date"`
	Weekday      string `json:"weekday"`
	Open         bool   `json:"open"`
	ClosedReason string `json:"closedReason"`
}

// MechanicDay is one cell of the planning grid.
type MechanicDay struct {
	Date         string      `json:"date"`
	PlannedHours float64     `json:"plannedHours"`
	OverBooked   bool        `json:"overBooked"`
	Entries      []PlanEntry `json:"entries"`
}

// MechanicWeek is one row of the planning grid.
type MechanicWeek struct {
	ID   string        `json:"id"`
	Name string        `json:"name"`
	Days []MechanicDay `json:"days"`
}

// PlanningWeek is the planning view from Monday to Saturday.
type PlanningWeek struct {
	WeekStart string         `json:"weekStart"`
	Days      []PlanningDay  `json:"days"`
	Mechanics []MechanicWeek `json:"mechanics"`
}

// Planning returns the planning of the week starting at the given Monday.
func (s *Store) Planning(monday time.Time) PlanningWeek {
	s.mu.RLock()
	defer s.mu.RUnlock()
	w := PlanningWeek{WeekStart: monday.Format(dateLayout), Days: []PlanningDay{}, Mechanics: []MechanicWeek{}}
	var dates []string
	for i := 0; i < 6; i++ {
		d := time.Date(monday.Year(), monday.Month(), monday.Day()+i, 0, 0, 0, 0, workshopLocation)
		reason := closedReason(d)
		w.Days = append(w.Days, PlanningDay{Date: d.Format(dateLayout), Weekday: d.Weekday().String(), Open: reason == "", ClosedReason: reason})
		dates = append(dates, d.Format(dateLayout))
	}
	mechs := make([]Mechanic, 0, len(s.mechanics))
	for _, m := range s.mechanics {
		mechs = append(mechs, m)
	}
	sort.Slice(mechs, func(i, j int) bool { return idLess(mechs[i].ID, mechs[j].ID) })
	for _, m := range mechs {
		row := MechanicWeek{ID: m.ID, Name: m.Name, Days: []MechanicDay{}}
		for _, date := range dates {
			cell := MechanicDay{Date: date, Entries: []PlanEntry{}}
			total := 0
			for id, p := range s.plans {
				if p.MechanicID != m.ID || p.Date != date || !s.plannedLocked(id) {
					continue
				}
				rep := s.repairs[id]
				total += p.minutes
				cell.Entries = append(cell.Entries, PlanEntry{RepairID: id, Number: rep.Number, Hours: float64(p.minutes) / 60, Urgent: rep.Urgent})
			}
			sort.Slice(cell.Entries, func(i, j int) bool { return cell.Entries[i].Number < cell.Entries[j].Number })
			cell.PlannedHours = float64(total) / 60
			cell.OverBooked = total > dayCapacityMinutes
			row.Days = append(row.Days, cell)
		}
		w.Mechanics = append(w.Mechanics, row)
	}
	return w
}
