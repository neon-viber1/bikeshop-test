package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"sync"
	"testing"
	"time"
)

// repairFixture builds a router with a bike, two mechanics and a controllable clock.
func repairFixture(t *testing.T) (http.Handler, *Store, Bike) {
	t.Helper()
	s := NewStore()
	base := time.Date(2025, 1, 1, 9, 0, 0, 0, time.UTC)
	var mu sync.Mutex
	s.now = func() time.Time { mu.Lock(); defer mu.Unlock(); base = base.Add(time.Second); return base }
	s.addMechanic(Mechanic{ID: "mech-1", Name: "A"})
	s.addMechanic(Mechanic{ID: "mech-2", Name: "B"})
	h := newRouter(s)
	c := mkCustomer(t, h, "Ann")
	return h, s, mkBike(t, h, c.ID, "Trek", "Domane", "F1", "road")
}

func mkRepair(t *testing.T, h http.Handler, bikeID, mech string) Repair {
	t.Helper()
	code, b := do(t, h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":"Fix","mechanicId":%q}`, bikeID, mech))
	if code != 201 {
		t.Fatalf("create repair: %d %s", code, b)
	}
	return decode[Repair](t, b)
}

func patchStatus(t *testing.T, h http.Handler, id, status string) (int, []byte) {
	return do(t, h, "PATCH", "/api/repairs/"+id+"/status", fmt.Sprintf(`{"status":%q}`, status))
}

var pathTo = map[string][]string{
	"received":          {},
	"diagnosed":         {"diagnosed"},
	"waiting_for_parts": {"diagnosed", "waiting_for_parts"},
	"in_repair":         {"diagnosed", "in_repair"},
	"ready":             {"diagnosed", "in_repair", "ready"},
	"collected":         {"diagnosed", "in_repair", "ready", "collected"},
	"cancelled":         {"cancelled"},
}

var wantAllowed = map[string][]string{
	"received":          {"diagnosed", "cancelled"},
	"diagnosed":         {"waiting_for_parts", "in_repair", "cancelled"},
	"waiting_for_parts": {"in_repair", "cancelled"},
	"in_repair":         {"waiting_for_parts", "ready", "cancelled"},
	"ready":             {"collected", "cancelled"},
	"collected":         {},
	"cancelled":         {},
}

func TestRepairTransitions(t *testing.T) {
	for _, from := range repairStatuses {
		for _, to := range repairStatuses {
			from, to := from, to
			ok := false
			for _, a := range wantAllowed[from] {
				ok = ok || a == to
			}
			t.Run(from+"->"+to, func(t *testing.T) {
				h, _, bike := repairFixture(t)
				r := mkRepair(t, h, bike.ID, "mech-1")
				for _, step := range pathTo[from] {
					if code, b := patchStatus(t, h, r.ID, step); code != 200 {
						t.Fatalf("setup %s: %d %s", step, code, b)
					}
				}
				before := decode[RepairWithHistory](t, func() []byte { _, b := do(t, h, "GET", "/api/repairs/"+r.ID, ""); return b }())
				code, b := patchStatus(t, h, r.ID, to)
				after := decode[RepairWithHistory](t, func() []byte { _, b := do(t, h, "GET", "/api/repairs/"+r.ID, ""); return b }())
				if ok {
					if code != 200 {
						t.Fatalf("status %d %s, want 200", code, b)
					}
					if got := decode[Repair](t, b); got.Status != to {
						t.Fatalf("status = %q", got.Status)
					}
					if len(after.History) != len(before.History)+1 {
						t.Fatalf("history len %d -> %d", len(before.History), len(after.History))
					}
					last := after.History[len(after.History)-1]
					if last.From != from || last.To != to {
						t.Fatalf("last change = %+v", last)
					}
					return
				}
				if code != 409 {
					t.Fatalf("status %d %s, want 409", code, b)
				}
				body := decode[struct {
					Error   string   `json:"error"`
					Field   string   `json:"field"`
					Allowed []string `json:"allowed"`
				}](t, b)
				if body.Error == "" || body.Field != "status" || body.Allowed == nil || !reflect.DeepEqual(body.Allowed, wantAllowed[from]) {
					t.Fatalf("body = %s, want allowed %v", b, wantAllowed[from])
				}
				if !reflect.DeepEqual(before, after) {
					t.Fatalf("repair changed after 409: %+v -> %+v", before, after)
				}
			})
		}
	}
}

func TestRepairStatusErrors(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "")
	code, b := patchStatus(t, h, r.ID, "bogus")
	if code != 409 {
		t.Fatalf("bogus: %d %s", code, b)
	}
	code, b = do(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `nope`)
	wantErr(t, code, b, 400, "body")
	code, b = do(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `{}`)
	wantErr(t, code, b, 400, "status")
	code, b = patchStatus(t, h, "r999", "diagnosed")
	wantErr(t, code, b, 404, "id")
	if code, _ = do(t, h, "PUT", "/api/repairs/"+r.ID+"/status", `{}`); code != 405 {
		t.Fatalf("PUT = %d", code)
	}
}

func TestRepairHistory(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	_, b := do(t, h, "GET", "/api/repairs/"+r.ID, "")
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		t.Fatal(err)
	}
	if string(raw["history"]) != "[]" {
		t.Fatalf("history = %s", raw["history"])
	}
	patchStatus(t, h, r.ID, "diagnosed")
	patchStatus(t, h, r.ID, "in_repair")
	_, b = do(t, h, "GET", "/api/repairs/"+r.ID, "")
	got := decode[RepairWithHistory](t, b)
	if len(got.History) != 2 || got.History[0].From != "received" || got.History[0].To != "diagnosed" ||
		got.History[1].From != "diagnosed" || got.History[1].To != "in_repair" {
		t.Fatalf("history = %+v", got.History)
	}
	if got.History[1].At.Before(got.History[0].At) || got.UpdatedAt.Before(got.CreatedAt) || !got.UpdatedAt.Equal(got.History[1].At) {
		t.Fatalf("timestamps = %+v", got)
	}
	if code, _ := do(t, h, "GET", "/api/repairs/r99", ""); code != 404 {
		t.Fatalf("unknown = %d", code)
	}
}

func TestRepairCreate(t *testing.T) {
	h, _, bike := repairFixture(t)
	r1 := mkRepair(t, h, bike.ID, "mech-1")
	r2 := mkRepair(t, h, bike.ID, "")
	if r1.Number != "R-0001" || r2.Number != "R-0002" || r1.Status != "received" || r1.MechanicID != "mech-1" || r1.BikeID != bike.ID {
		t.Fatalf("repairs = %+v %+v", r1, r2)
	}
	_, b := do(t, h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":"x"}`, bike.ID))
	var raw map[string]any
	_ = json.Unmarshal(b, &raw)
	if len(raw) != 8 {
		t.Fatalf("fields = %v", raw)
	}
	code, b := do(t, h, "POST", "/api/repairs", `{"description":"x"}`)
	wantErr(t, code, b, 400, "bikeId")
	code, b = do(t, h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":" "}`, bike.ID))
	wantErr(t, code, b, 400, "description")
	code, b = do(t, h, "POST", "/api/repairs", `{"bikeId":"b99","description":"x"}`)
	wantErr(t, code, b, 404, "bikeId")
	code, b = do(t, h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":"x","mechanicId":"mech-9"}`, bike.ID))
	wantErr(t, code, b, 404, "mechanicId")
	code, b = do(t, h, "POST", "/api/repairs", `bad`)
	wantErr(t, code, b, 400, "body")
}

func TestRepairList(t *testing.T) {
	h, _, bike := repairFixture(t)
	c := mkCustomer(t, h, "Bob")
	bike2 := mkBike(t, h, c.ID, "Cube", "K", "F2", "city")
	r1 := mkRepair(t, h, bike.ID, "mech-1")
	r2 := mkRepair(t, h, bike.ID, "mech-2")
	r3 := mkRepair(t, h, bike2.ID, "mech-1")
	patchStatus(t, h, r2.ID, "diagnosed")
	patchStatus(t, h, r3.ID, "cancelled")
	ids := func(qs string) []string {
		code, b := do(t, h, "GET", "/api/repairs"+qs, "")
		if code != 200 {
			t.Fatalf("%s: %d %s", qs, code, b)
		}
		out := []string{}
		for _, r := range decode[[]Repair](t, b) {
			out = append(out, r.ID)
		}
		return out
	}
	cases := []struct {
		qs   string
		want []string
	}{
		{"", []string{r3.ID, r2.ID, r1.ID}},
		{"?status=received", []string{r1.ID}},
		{"?status=received&status=cancelled", []string{r3.ID, r1.ID}},
		{"?mechanicId=mech-1", []string{r3.ID, r1.ID}},
		{"?bikeId=" + url.QueryEscape(bike.ID), []string{r2.ID, r1.ID}},
		{"?bikeId=" + bike.ID + "&mechanicId=mech-1&status=received", []string{r1.ID}},
		{"?status=ready", []string{}},
		{"?bikeId=nope", []string{}},
	}
	for _, c := range cases {
		if got := ids(c.qs); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%q = %v, want %v", c.qs, got, c.want)
		}
	}
	_, b := do(t, h, "GET", "/api/repairs?status=ready", "")
	if string(b) != "[]\n" {
		t.Errorf("empty body = %q", b)
	}
	code, b := do(t, h, "GET", "/api/repairs?status=bogus", "")
	wantErr(t, code, b, 400, "status")
}

func TestMechanicsAndSeed(t *testing.T) {
	s := NewStore()
	if len(s.ListMechanics()) != 0 || s.RepairCount() != 0 {
		t.Fatal("new store not empty")
	}
	SeedStore(s)
	h := newRouter(s)
	_, b := do(t, h, "GET", "/api/mechanics", "")
	ms := decode[[]Mechanic](t, b)
	if len(ms) != 3 || ms[0].ID != "mech-1" || ms[1].ID != "mech-2" || ms[2].ID != "mech-3" {
		t.Fatalf("mechanics = %+v", ms)
	}
	if s.RepairCount() != 10 {
		t.Fatalf("repairs = %d", s.RepairCount())
	}
	_, b = do(t, h, "GET", "/api/repairs", "")
	reps := decode[[]Repair](t, b)
	seen := map[string]bool{}
	for i, r := range reps {
		seen[r.Status] = true
		if i > 0 && r.CreatedAt.After(reps[i-1].CreatedAt) {
			t.Errorf("not newest first at %d", i)
		}
		_, b := do(t, h, "GET", "/api/repairs/"+r.ID, "")
		full := decode[RepairWithHistory](t, b)
		cur := "received"
		for _, ch := range full.History {
			if ch.From != cur || !contains(allowedNext(cur), ch.To) {
				t.Errorf("%s: illegal history %+v", r.ID, full.History)
			}
			cur = ch.To
		}
		if cur != r.Status {
			t.Errorf("%s: history ends at %s, status %s", r.ID, cur, r.Status)
		}
	}
	for _, st := range repairStatuses {
		if !seen[st] {
			t.Errorf("seed lacks status %s", st)
		}
	}
}

func TestRepairConcurrentPatch(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	var wg sync.WaitGroup
	codes := make([]int, 12)
	for i := range codes {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			codes[i], _ = patchStatus(t, h, r.ID, "diagnosed")
		}(i)
	}
	wg.Wait()
	ok := 0
	for _, c := range codes {
		if c == 200 {
			ok++
		} else if c != 409 {
			t.Fatalf("code %d", c)
		}
	}
	if ok != 1 {
		t.Fatalf("%d successes, want 1", ok)
	}
	_, b := do(t, h, "GET", "/api/repairs/"+r.ID, "")
	if n := len(decode[RepairWithHistory](t, b).History); n != 1 {
		t.Fatalf("history len %d", n)
	}
}
