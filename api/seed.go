package main

import "fmt"

// SeedStore loads the demo data: 12 customers and 25 bikes.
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
}
