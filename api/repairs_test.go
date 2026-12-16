package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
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

// doHdr is like do with request headers and returns the response headers too.
func doHdr(t *testing.T, h http.Handler, method, path, body string, hdr map[string]string) (int, []byte, http.Header) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes(), rec.Header()
}

func getETag(t *testing.T, h http.Handler, id string) string {
	t.Helper()
	code, b, hd := doHdr(t, h, "GET", "/api/repairs/"+id, "", nil)
	if code != 200 {
		t.Fatalf("get repair: %d %s", code, b)
	}
	return hd.Get("ETag")
}

func patchStatusIf(t *testing.T, h http.Handler, id, status, etag string) (int, []byte, http.Header) {
	t.Helper()
	hdr := map[string]string{}
	if etag != "" {
		hdr["If-Match"] = etag
	}
	return doHdr(t, h, "PATCH", "/api/repairs/"+id+"/status", fmt.Sprintf(`{"status":%q}`, status), hdr)
}

// patchStatus reads the current ETag and sends the change with it.
func patchStatus(t *testing.T, h http.Handler, id, status string) (int, []byte) {
	t.Helper()
	_, _, hd := doHdr(t, h, "GET", "/api/repairs/"+id, "", nil)
	etag := hd.Get("ETag")
	if etag == "" { // unknown id: send a placeholder so the 404 is reported
		etag = `"0"`
	}
	code, b, _ := patchStatusIf(t, h, id, status, etag)
	return code, b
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
	hdr := map[string]string{"If-Match": getETag(t, h, r.ID)}
	code, b, _ = doHdr(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `nope`, hdr)
	wantErr(t, code, b, 400, "body")
	code, b, _ = doHdr(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `{}`, hdr)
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
	if len(raw) != 9 || raw["urgent"] != false {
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

// snapshot returns the raw GET body and ETag of a repair.
func snapshot(t *testing.T, h http.Handler, id string) (string, string) {
	t.Helper()
	_, b, hd := doHdr(t, h, "GET", "/api/repairs/"+id, "", nil)
	return string(b), hd.Get("ETag")
}

func TestRepairETag(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	e1 := getETag(t, h, r.ID)
	if len(e1) < 3 || e1[0] != '"' || e1[len(e1)-1] != '"' {
		t.Fatalf("ETag %q is not a quoted tag", e1)
	}
	if e2 := getETag(t, h, r.ID); e2 != e1 {
		t.Fatalf("ETag changed without a change: %q -> %q", e1, e2)
	}
	seen := map[string]bool{e1: true}
	prev := e1
	for _, to := range []string{"diagnosed", "in_repair", "ready"} {
		code, b, hd := patchStatusIf(t, h, r.ID, to, prev)
		if code != 200 {
			t.Fatalf("patch %s: %d %s", to, code, b)
		}
		next := hd.Get("ETag")
		if seen[next] || next == "" {
			t.Fatalf("ETag %q not new after %s", next, to)
		}
		seen[next] = true
		if got := getETag(t, h, r.ID); got != next {
			t.Fatalf("PATCH ETag %q != GET ETag %q", next, got)
		}
		prev = next
	}
}

func TestRepairIfMatchRequired(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	before, e := snapshot(t, h, r.ID)
	code, b, _ := patchStatusIf(t, h, r.ID, "diagnosed", "")
	wantErr(t, code, b, 428, "If-Match")
	if after, e2 := snapshot(t, h, r.ID); after != before || e2 != e {
		t.Fatalf("428 changed the repair:\n%s\n%s", before, after)
	}
	// unknown id stays 404
	code, b, _ = patchStatusIf(t, h, "r999", "diagnosed", "")
	wantErr(t, code, b, 404, "id")
}

func TestRepairStaleIfMatch(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	e1 := getETag(t, h, r.ID)
	if code, b, _ := patchStatusIf(t, h, r.ID, "diagnosed", e1); code != 200 {
		t.Fatalf("first: %d %s", code, b)
	}
	before, cur := snapshot(t, h, r.ID)
	code, b, hd := patchStatusIf(t, h, r.ID, "in_repair", e1)
	if code != 412 {
		t.Fatalf("stale: %d %s", code, b)
	}
	got := decode[RepairWithHistory](t, b)
	if got.Status != "diagnosed" || len(got.History) != 1 {
		t.Fatalf("412 body is not the current repair: %s", b)
	}
	if hd.Get("ETag") != cur {
		t.Fatalf("412 ETag %q, want %q", hd.Get("ETag"), cur)
	}
	if strings.TrimSpace(string(b)) != strings.TrimSpace(before) {
		t.Fatalf("412 body differs from GET:\n%s\n%s", b, before)
	}
	if after, e := snapshot(t, h, r.ID); after != before || e != cur {
		t.Fatalf("412 changed the repair")
	}
	// stale beats an illegal transition
	if code, _, _ := patchStatusIf(t, h, r.ID, "collected", e1); code != 412 {
		t.Fatalf("stale+illegal: %d", code)
	}
}

func TestRepairIfMatchForms(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	e := getETag(t, h, r.ID)
	before, _ := snapshot(t, h, r.ID)
	for _, bad := range []string{"W/" + e, "abc", `"999"`, e[1 : len(e)-1]} {
		if code, b, _ := patchStatusIf(t, h, r.ID, "diagnosed", bad); code != 412 {
			t.Fatalf("If-Match %q: %d %s", bad, code, b)
		}
	}
	if after, _ := snapshot(t, h, r.ID); after != before {
		t.Fatalf("refused requests changed the repair")
	}
	if code, b, _ := patchStatusIf(t, h, r.ID, "diagnosed", `"999", `+e); code != 200 {
		t.Fatalf("list: %d %s", code, b)
	}
	if code, b, _ := patchStatusIf(t, h, r.ID, "in_repair", "*"); code != 200 {
		t.Fatalf("*: %d %s", code, b)
	}
}

func TestRepairRefusalsChangeNothing(t *testing.T) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	e := getETag(t, h, r.ID)
	before, _ := snapshot(t, h, r.ID)
	hdr := map[string]string{"If-Match": e}
	if code, _, _ := patchStatusIf(t, h, r.ID, "collected", e); code != 409 {
		t.Fatalf("illegal transition: %d", code)
	}
	if code, _, _ := doHdr(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `nope`, hdr); code != 400 {
		t.Fatalf("bad body: %d", code)
	}
	if code, _, _ := doHdr(t, h, "PATCH", "/api/repairs/"+r.ID+"/status", `{}`, hdr); code != 400 {
		t.Fatalf("empty status: %d", code)
	}
	if code, _, _ := patchStatusIf(t, h, "r999", "diagnosed", e); code != 404 {
		t.Fatalf("unknown: %d", code)
	}
	if after, e2 := snapshot(t, h, r.ID); after != before || e2 != e {
		t.Fatalf("refusals changed the repair")
	}
}

// runSameETag sends one PATCH per target at the same time, all with the same ETag.
func runSameETag(t *testing.T, targets []string) {
	h, _, bike := repairFixture(t)
	r := mkRepair(t, h, bike.ID, "mech-1")
	etag := getETag(t, h, r.ID)
	codes := make([]int, len(targets))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range targets {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			codes[i], _, _ = patchStatusIf(t, h, r.ID, targets[i], etag)
		}(i)
	}
	close(start)
	wg.Wait()
	ok, stale := 0, 0
	for _, c := range codes {
		switch c {
		case 200:
			ok++
		case 412:
			stale++
		default:
			t.Fatalf("unexpected code %d", c)
		}
	}
	if ok != 1 || stale != len(targets)-1 {
		t.Fatalf("%d successes and %d stale of %d, want exactly one success", ok, stale, len(targets))
	}
	_, b := do(t, h, "GET", "/api/repairs/"+r.ID, "")
	if n := len(decode[RepairWithHistory](t, b).History); n != 1 {
		t.Fatalf("history len %d, want 1", n)
	}
}

func TestRepairConcurrentSameETag(t *testing.T) {
	same := make([]string, 20)
	mixed := make([]string, 20)
	for i := range same {
		same[i] = "diagnosed"
		mixed[i] = []string{"diagnosed", "cancelled"}[i%2]
	}
	t.Run("same target", func(t *testing.T) { runSameETag(t, same) })
	// both targets are legal from received, so only the ETag keeps one from winning over the other
	t.Run("different targets", func(t *testing.T) { runSameETag(t, mixed) })
}
