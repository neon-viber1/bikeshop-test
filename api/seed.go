package main

import (
	"fmt"
	"time"
)

// SeedStore loads the demo data: 12 customers, 25 bikes, 3 mechanics, 10 repairs and 30 parts.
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
	seedParts(s)
}

// seedParts loads 30 parts, five of them low on stock.
func seedParts(s *Store) {
	seed := []Part{
		// low on stock (stock <= minimumStock)
		{SKU: "BRK-001", Name: "Disc brake pads", PriceCents: 2499, Stock: 0, MinimumStock: 5},
		{SKU: "CHN-001", Name: "9-speed chain", PriceCents: 2199, Stock: 3, MinimumStock: 3},
		{SKU: "TUB-001", Name: "Inner tube 700x25c", PriceCents: 799, Stock: 4, MinimumStock: 10},
		{SKU: "CBL-001", Name: "Brake cable", PriceCents: 399, Stock: 2, MinimumStock: 6},
		{SKU: "GRP-001", Name: "Handlebar grips", PriceCents: 1299, Stock: 1, MinimumStock: 4},
		// well stocked
		{SKU: "BRK-002", Name: "Rim brake pads", PriceCents: 1099, Stock: 20, MinimumStock: 5},
		{SKU: "BRK-003", Name: "Brake lever", PriceCents: 1899, Stock: 12, MinimumStock: 4},
		{SKU: "BRK-004", Name: "Brake rotor 160mm", PriceCents: 2999, Stock: 9, MinimumStock: 3},
		{SKU: "CHN-002", Name: "11-speed chain", PriceCents: 3499, Stock: 15, MinimumStock: 4},
		{SKU: "CHN-003", Name: "Chain quick link", PriceCents: 549, Stock: 40, MinimumStock: 10},
		{SKU: "TUB-002", Name: "Inner tube 26x2.0", PriceCents: 849, Stock: 25, MinimumStock: 10},
		{SKU: "TUB-003", Name: "Tubeless sealant", PriceCents: 1599, Stock: 14, MinimumStock: 5},
		{SKU: "TIR-001", Name: "Road tire 700x25c", PriceCents: 3999, Stock: 18, MinimumStock: 6},
		{SKU: "TIR-002", Name: "Mountain tire 29x2.3", PriceCents: 5499, Stock: 11, MinimumStock: 4},
		{SKU: "CBL-002", Name: "Gear cable", PriceCents: 349, Stock: 30, MinimumStock: 8},
		{SKU: "CBL-003", Name: "Cable housing 5mm", PriceCents: 299, Stock: 50, MinimumStock: 10},
		{SKU: "GRP-002", Name: "Bar tape", PriceCents: 1499, Stock: 16, MinimumStock: 5},
		{SKU: "PDL-001", Name: "Platform pedals", PriceCents: 2899, Stock: 8, MinimumStock: 3},
		{SKU: "PDL-002", Name: "Clipless pedals", PriceCents: 7999, Stock: 6, MinimumStock: 2},
		{SKU: "SDL-001", Name: "Saddle", PriceCents: 3999, Stock: 7, MinimumStock: 2},
		{SKU: "SPT-001", Name: "Seatpost 27.2mm", PriceCents: 2799, Stock: 10, MinimumStock: 3},
		{SKU: "WHL-001", Name: "Spoke 14g", PriceCents: 99, Stock: 200, MinimumStock: 50},
		{SKU: "WHL-002", Name: "Rim tape", PriceCents: 499, Stock: 35, MinimumStock: 10},
		{SKU: "LGT-001", Name: "Front light", PriceCents: 2495, Stock: 13, MinimumStock: 4},
		{SKU: "LGT-002", Name: "Rear light", PriceCents: 1795, Stock: 17, MinimumStock: 4},
		{SKU: "LCK-001", Name: "D-lock", PriceCents: 4999, Stock: 5, MinimumStock: 2},
		{SKU: "BTL-001", Name: "Bottle cage", PriceCents: 899, Stock: 22, MinimumStock: 6},
		{SKU: "LUB-001", Name: "Chain lube", PriceCents: 1099, Stock: 19, MinimumStock: 5},
		{SKU: "BBR-001", Name: "Bottom bracket", PriceCents: 3299, Stock: 6, MinimumStock: 2},
		{SKU: "DER-001", Name: "Derailleur hanger", PriceCents: 1999, Stock: 9, MinimumStock: 3},
	}
	for _, p := range seed {
		_, _ = s.CreatePart(p)
	}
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
