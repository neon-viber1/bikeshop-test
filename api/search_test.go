package main

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
)

func searchFixture(t *testing.T) (http.Handler, *Store) {
	t.Helper()
	s := NewStore()
	h := newRouter(s)
	a := s.CreateCustomer(Customer{Name: "Anna Kowalski", Phone: "+31 6 5550 0100", Email: "anna@example.com"})
	z := s.CreateCustomer(Customer{Name: "Zed Weber", Phone: "06-1234", Email: "zed@mail.org"})
	b1, _ := s.CreateBike(Bike{CustomerID: a.ID, Brand: "Gazelle", Model: "Ultimate", FrameNumber: "FR-01001", Type: "city"})
	b2, _ := s.CreateBike(Bike{CustomerID: z.ID, Brand: "Stromer", Model: "ST3", FrameNumber: "FR-01002", Type: "electric"})
	if _, err := s.CreateRepair(Repair{BikeID: b1.ID, Description: "Replace rear tyre"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateRepair(Repair{BikeID: b2.ID, Description: "Fix puncture"}); err != nil {
		t.Fatal(err)
	}
	return h, s
}

func TestSearchMatches(t *testing.T) {
	h, _ := searchFixture(t)
	cases := []struct {
		q               string
		cust, bike, rep int
	}{
		{"anna", 1, 1, 1},
		{"ANNA KOWALSKI", 1, 1, 1},
		{"  anna  ", 1, 1, 1},
		{"0100", 1, 2, 2},
		{"5550 0100", 1, 0, 0},
		{"+31 6 5550", 1, 0, 0},
		{"31-6-5550-0100", 1, 0, 0},
		{"zed@mail", 1, 0, 0},
		{"gazelle", 0, 1, 1},
		{"st3", 0, 1, 1},
		{"FR-01001", 0, 1, 1},
		{"r-0001", 0, 0, 1},
		{"R-0002", 0, 0, 1},
		{"puncture", 0, 0, 1},
		{"nothing-here", 0, 0, 0},
		{"", 0, 0, 0},
		{"   ", 0, 0, 0},
	}
	for _, c := range cases {
		code, body := do(t, h, "GET", "/api/search?q="+url.QueryEscape(c.q), "")
		if code != 200 {
			t.Fatalf("%q: %d %s", c.q, code, body)
		}
		r := decode[SearchResult](t, body)
		if len(r.Customers) != c.cust || len(r.Bikes) != c.bike || len(r.Repairs) != c.rep {
			t.Errorf("%q: got %d/%d/%d want %d/%d/%d", c.q, len(r.Customers), len(r.Bikes), len(r.Repairs), c.cust, c.bike, c.rep)
		}
	}
}

func TestSearchShortDigitsDoNotMatchPhoneDigits(t *testing.T) {
	_, s := searchFixture(t)
	// "16" would match the phone digits (316...) only by digit normalisation; under 3 digits it must not.
	if r := s.Search("16", 8); len(r.Customers) != 0 {
		t.Fatalf("got %v", r.Customers)
	}
}

func TestSearchRepairContext(t *testing.T) {
	h, _ := searchFixture(t)
	_, body := do(t, h, "GET", "/api/search?q=r-0001", "")
	r := decode[SearchResult](t, body)
	hit := r.Repairs[0]
	if hit.Number != "R-0001" || hit.Status != "received" || hit.Bike.FrameNumber != "FR-01001" || hit.Customer.Name != "Anna Kowalski" {
		t.Fatalf("%+v", hit)
	}
}

func TestSearchEmptyGroupsAreArrays(t *testing.T) {
	h, _ := searchFixture(t)
	for _, u := range []string{"/api/search", "/api/search?q=", "/api/search?q=zzzz"} {
		_, body := do(t, h, "GET", u, "")
		for _, k := range []string{`"customers":[]`, `"bikes":[]`, `"repairs":[]`} {
			if !strings.Contains(string(body), k) {
				t.Errorf("%s: %s missing %s", u, body, k)
			}
		}
	}
}

func TestSearchLimitAndTotals(t *testing.T) {
	h, s := searchFixture(t)
	for i := 0; i < 5; i++ {
		c := s.CreateCustomer(Customer{Name: fmt.Sprintf("Many %d", i), Phone: "1"})
		_, _ = s.CreateBike(Bike{CustomerID: c.ID, Brand: "B", Model: "M", FrameNumber: fmt.Sprintf("M-%d", i), Type: "city"})
	}
	_, body := do(t, h, "GET", "/api/search?q=many&limit=2", "")
	r := decode[SearchResult](t, body)
	if len(r.Customers) != 2 || r.CustomersTotal != 5 || len(r.Bikes) != 2 || r.BikesTotal != 5 {
		t.Fatalf("%+v", r)
	}
	if r.Customers[0].Name != "Many 0" {
		t.Fatalf("not sorted by name: %v", r.Customers)
	}
	_, body = do(t, h, "GET", "/api/search?q=many", "")
	if r = decode[SearchResult](t, body); len(r.Customers) != 5 {
		t.Fatalf("default limit: %d", len(r.Customers))
	}
}

func TestSearchRepairsNewestFirst(t *testing.T) {
	h, _ := searchFixture(t)
	_, body := do(t, h, "GET", "/api/search?q=r-000", "")
	r := decode[SearchResult](t, body)
	if len(r.Repairs) != 2 || r.Repairs[0].Number != "R-0002" {
		t.Fatalf("%+v", r.Repairs)
	}
}

func TestSearchValidation(t *testing.T) {
	h, _ := searchFixture(t)
	for _, l := range []string{"0", "21", "abc", "-1", "1.5"} {
		code, body := do(t, h, "GET", "/api/search?q=a&limit="+l, "")
		if code != 400 || !strings.Contains(string(body), `"field":"limit"`) {
			t.Errorf("limit=%s: %d %s", l, code, body)
		}
	}
	for _, l := range []string{"1", "20"} {
		if code, _ := do(t, h, "GET", "/api/search?q=a&limit="+l, ""); code != 200 {
			t.Errorf("limit=%s: %d", l, code)
		}
	}
	if code, _ := do(t, h, "POST", "/api/search", "{}"); code != 405 {
		t.Errorf("POST: %d", code)
	}
}

func TestSearchSeed(t *testing.T) {
	s := NewStore()
	SeedStore(s)
	r := s.Search("R-0001", 8)
	if len(r.Repairs) != 1 || r.Repairs[0].ID != "r1" {
		t.Fatalf("%+v", r.Repairs)
	}
	r = s.Search("Anna", 8)
	if len(r.Customers) != 1 || r.Customers[0].ID != "c1" || len(r.Bikes) == 0 {
		t.Fatalf("%+v", r)
	}
	if r = s.Search("0100", 8); len(r.Customers) != 1 || r.Customers[0].Name != "Anna Kowalski" {
		t.Fatalf("%+v", r.Customers)
	}
}

func TestSearchConcurrentWithWrites(t *testing.T) {
	h, s := searchFixture(t)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func(i int) {
			defer wg.Done()
			s.CreateCustomer(Customer{Name: fmt.Sprintf("Race %d", i), Phone: "1"})
		}(i)
		go func() {
			defer wg.Done()
			if code, _ := do(t, h, "GET", "/api/search?q=race", ""); code != 200 {
				t.Error(code)
			}
		}()
	}
	wg.Wait()
}
