package main

import (
	"fmt"
	"time"
)

// SeedStore loads the demo data: 12 customers, 25 bikes, 3 mechanics and 10 repairs.
func SeedStore(s *Store) {
	names := []string{"Anna Kowalski", "Ben Carter", "Chloe Dubois", "Dmitri Ivanov", "Elena Rossi", "Farid Haddad",
		"Greta Larsen", "Hugo Martin", "Iris Tanaka", "Jonas Weber", "Katya Novak", "Liam O'Brien"}
	ids := make([]string, len(names))
	for i, n := range names {
		c := s.CreateCustomer(Customer{
			Name:  n,
			Phone: fmt.Sprintf("+31 6 5550 %04d", 100+i),
			Email: fmt.Sprintf("customer%d@example.com", i+1),
		})
		ids[i] = c.ID
	}
	brands := []struct{ brand, model string }{
		{"Gazelle", "Ultimate"}, {"Trek", "Domane"}, {"Specialized", "Rockhopper"}, {"Babboe", "Big-E"},
		{"Cube", "Kathmandu"}, {"Batavus", "Fonk"}, {"Giant", "Defy"}, {"Cannondale", "Trail"},
		{"Riese & Müller", "Packster"}, {"Stromer", "ST3"}, {"Brompton", "C Line"}, {"Canyon", "Endurace"},
		{"Scott", "Aspect"}, {"Urban Arrow", "Family"},
	}
	types := []string{"city", "road", "mountain", "cargo", "electric"}
	for i := 0; i < 25; i++ {
		bm := brands[i%len(brands)]
		_, err := s.CreateBike(Bike{
			CustomerID:  ids[i%len(ids)],
			Brand:       bm.brand,
			Model:       bm.model,
			FrameNumber: fmt.Sprintf("FR-%05d", 1001+i),
			Type:        types[i%len(types)],
		})
		if err != nil {
			panic(err)
		}
	}
	seedRepairs(s)
}

// seedRepairs adds three mechanics and ten repairs spread over all statuses.
// Each repair is moved along legal transitions so its history is real.
func seedRepairs(s *Store) {
	for i, n := range []string{"Sam Visser", "Noor Bakker", "Joris de Vries"} {
		s.addMechanic(Mechanic{ID: fmt.Sprintf("mech-%d", i+1), Name: n})
	}
	// A fixed clock that advances one minute per call keeps ordering deterministic.
	clock := time.Now().UTC().Add(-48 * time.Hour).Truncate(time.Second)
	s.now = func() time.Time { clock = clock.Add(time.Minute); return clock }
	defer func() { s.now = time.Now }()

	paths := map[string][]string{
		StatusReceived:        {},
		StatusDiagnosed:       {StatusDiagnosed},
		StatusWaitingForParts: {StatusDiagnosed, StatusWaitingForParts},
		StatusInRepair:        {StatusDiagnosed, StatusInRepair},
		StatusReady:           {StatusDiagnosed, StatusInRepair, StatusReady},
		StatusCollected:       {StatusDiagnosed, StatusInRepair, StatusReady, StatusCollected},
		StatusCancelled:       {StatusCancelled},
	}
	plan := []struct{ status, desc string }{
		{StatusCollected, "Replace rear tyre"},
		{StatusCancelled, "Respray frame"},
		{StatusReady, "Adjust gears"},
		{StatusInRepair, "Replace chain and cassette"},
		{StatusWaitingForParts, "Fit new hydraulic brake set"},
		{StatusInRepair, "Straighten front wheel"},
		{StatusDiagnosed, "Check electric motor error"},
		{StatusDiagnosed, "Fix squeaking bottom bracket"},
		{StatusReceived, "Annual service"},
		{StatusReceived, "Fix puncture"},
	}
	for i, p := range plan {
		r, err := s.CreateRepair(Repair{
			BikeID:      fmt.Sprintf("b%d", i+1),
			Description: p.desc,
			MechanicID:  fmt.Sprintf("mech-%d", i%3+1),
		})
		if err != nil {
			panic(err)
		}
		for _, to := range paths[p.status] {
			s.mu.Lock()
			cur := s.repairs[r.ID]
			_, err := s.transitionLocked(r.ID, cur, to)
			s.mu.Unlock()
			if err != nil {
				panic(err)
			}
		}
	}
}
