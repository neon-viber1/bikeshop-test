package main

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
)

type partsFixture struct {
	h      http.Handler
	repair Repair
	part   Part
}

func newPartsFixture(t *testing.T, stock int) partsFixture {
	t.Helper()
	h, s, b := repairFixture(t)
	p, err := s.CreatePart(Part{SKU: "SKU-1", Name: "Brake pad", PriceCents: 1250, Stock: stock})
	if err != nil {
		t.Fatal(err)
	}
	return partsFixture{h: h, repair: mkRepair(t, h, b.ID, ""), part: p}
}

func (f partsFixture) add(t *testing.T, qty int) (int, []byte) {
	return do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/parts", fmt.Sprintf(`{"partId":%q,"quantity":%d}`, f.part.ID, qty))
}

func (f partsFixture) stock(t *testing.T) int {
	t.Helper()
	code, b := do(t, f.h, "GET", "/api/parts/"+f.part.ID, "")
	if code != 200 {
		t.Fatalf("get part: %d", code)
	}
	return decode[Part](t, b).Stock
}

func (f partsFixture) get(t *testing.T) RepairWithHistory {
	t.Helper()
	_, b := do(t, f.h, "GET", "/api/repairs/"+f.repair.ID, "")
	return decode[RepairWithHistory](t, b)
}

func (f partsFixture) history(t *testing.T) []StockChange {
	t.Helper()
	_, b := do(t, f.h, "GET", "/api/parts/"+f.part.ID+"/stock-history", "")
	return decode[[]StockChange](t, b)
}

func TestAddReservesStockAndLogsRepairNumber(t *testing.T) {
	f := newPartsFixture(t, 10)
	code, b := f.add(t, 3)
	if code != 201 {
		t.Fatalf("add: %d %s", code, b)
	}
	if got := f.stock(t); got != 7 {
		t.Fatalf("stock = %d", got)
	}
	r := f.get(t)
	if len(r.Parts) != 1 || r.Parts[0].Quantity != 3 || r.Parts[0].UnitPriceCents != 1250 || r.Parts[0].LineTotalCents != 3750 {
		t.Fatalf("parts: %+v", r.Parts)
	}
	if r.Totals.TotalCents != 3750 {
		t.Fatalf("totals: %+v", r.Totals)
	}
	h := f.history(t)
	if len(h) != 1 || h[0].Delta != -3 || h[0].Reason != f.repair.Number {
		t.Fatalf("history: %+v", h)
	}
	// adding the same part again grows the line
	f.add(t, 1)
	if r := f.get(t); len(r.Parts) != 1 || r.Parts[0].Quantity != 4 || f.stock(t) != 6 {
		t.Fatalf("merge: %+v stock %d", r.Parts, f.stock(t))
	}
}

func TestQuantityChangeAndRemoveRelease(t *testing.T) {
	f := newPartsFixture(t, 10)
	f.add(t, 5)
	line := f.get(t).Parts[0].ID
	base := "/api/repairs/" + f.repair.ID + "/parts/" + line
	if code, b := do(t, f.h, "PATCH", base, `{"quantity":2}`); code != 200 {
		t.Fatalf("lower: %d %s", code, b)
	}
	if f.stock(t) != 8 {
		t.Fatalf("stock after lower = %d", f.stock(t))
	}
	if code, b := do(t, f.h, "PATCH", base, `{"quantity":4}`); code != 200 {
		t.Fatalf("raise: %d %s", code, b)
	}
	if f.stock(t) != 6 {
		t.Fatalf("stock after raise = %d", f.stock(t))
	}
	if code, _ := do(t, f.h, "PATCH", base, `{"quantity":0}`); code != 400 {
		t.Fatalf("zero qty: %d", code)
	}
	if code, b := do(t, f.h, "DELETE", base, ""); code != 200 {
		t.Fatalf("remove: %d %s", code, b)
	}
	if f.stock(t) != 10 || len(f.get(t).Parts) != 0 {
		t.Fatalf("stock after remove = %d", f.stock(t))
	}
	for _, c := range f.history(t) {
		if c.Reason != f.repair.Number {
			t.Fatalf("reason %q", c.Reason)
		}
	}
	if code, _ := do(t, f.h, "DELETE", base, ""); code != 404 {
		t.Fatalf("second remove: %d", code)
	}
}

func TestInsufficientStockChangesNothing(t *testing.T) {
	f := newPartsFixture(t, 3)
	code, b := f.add(t, 4)
	if code != 409 {
		t.Fatalf("add: %d %s", code, b)
	}
	if f.stock(t) != 3 || len(f.get(t).Parts) != 0 || len(f.history(t)) != 0 {
		t.Fatal("state changed")
	}
	f.add(t, 2)
	line := f.get(t).Parts[0].ID
	code, b = do(t, f.h, "PATCH", "/api/repairs/"+f.repair.ID+"/parts/"+line, `{"quantity":5}`)
	if code != 409 {
		t.Fatalf("raise: %d %s", code, b)
	}
	if f.stock(t) != 1 || f.get(t).Parts[0].Quantity != 2 {
		t.Fatal("state changed on raise")
	}
}

func TestReadyKeepsStockAndCancelReleasesOnce(t *testing.T) {
	for _, path := range [][]string{{}, {"diagnosed", "in_repair"}, {"diagnosed", "in_repair", "ready"}} {
		f := newPartsFixture(t, 10)
		f.add(t, 4)
		for _, st := range path {
			if code, b := patchStatus(t, f.h, f.repair.ID, st); code != 200 {
				t.Fatalf("%s: %d %s", st, code, b)
			}
			if f.stock(t) != 6 {
				t.Fatalf("stock changed at %s", st)
			}
		}
		if code, b := patchStatus(t, f.h, f.repair.ID, "cancelled"); code != 200 {
			t.Fatalf("cancel: %d %s", code, b)
		}
		if f.stock(t) != 10 {
			t.Fatalf("stock after cancel from %v = %d", path, f.stock(t))
		}
		if code, _ := patchStatus(t, f.h, f.repair.ID, "cancelled"); code != 409 {
			t.Fatalf("second cancel: %d", code)
		}
		if f.stock(t) != 10 || len(f.get(t).Parts) != 1 {
			t.Fatal("second cancel changed state or lines vanished")
		}
		if h := f.history(t); len(h) != 2 || h[0].Delta != 4 || h[0].Reason != f.repair.Number {
			t.Fatalf("history: %+v", h)
		}
	}
}

func TestLockedRepairs(t *testing.T) {
	for _, path := range [][]string{{"cancelled"}, {"diagnosed", "in_repair", "ready", "collected"}} {
		f := newPartsFixture(t, 10)
		f.add(t, 2)
		line := f.get(t).Parts[0].ID
		for _, st := range path {
			patchStatus(t, f.h, f.repair.ID, st)
		}
		base := "/api/repairs/" + f.repair.ID
		for _, c := range [][3]string{
			{"POST", base + "/parts", fmt.Sprintf(`{"partId":%q,"quantity":1}`, f.part.ID)},
			{"PATCH", base + "/parts/" + line, `{"quantity":1}`},
			{"DELETE", base + "/parts/" + line, ""},
			{"PUT", base + "/labour", `{"minutes":15}`},
		} {
			if code, b := do(t, f.h, c[0], c[1], c[2]); code != 409 {
				t.Fatalf("%v %s: %d %s", path, c[0], code, b)
			}
		}
	}
}

func TestLabour(t *testing.T) {
	f := newPartsFixture(t, 10)
	url := "/api/repairs/" + f.repair.ID + "/labour"
	for _, m := range []int{0, 15, 45, 480} {
		code, b := do(t, f.h, "PUT", url, fmt.Sprintf(`{"minutes":%d}`, m))
		if code != 200 {
			t.Fatalf("%d: %d %s", m, code, b)
		}
		if r := decode[RepairWithHistory](t, b); r.Labour.TotalCents != int64(m/15*1500) || r.Totals.TotalCents != r.Labour.TotalCents {
			t.Fatalf("%d: %+v", m, r.Labour)
		}
	}
	for _, body := range []string{`{"minutes":10}`, `{"minutes":-15}`, `{"minutes":7}`, `{"minutes":1.5}`, `{}`, `{"minutes":1455}`} {
		if code, _ := do(t, f.h, "PUT", url, body); code != 400 {
			t.Fatalf("%s: %d", body, code)
		}
	}
	f.add(t, 2)
	do(t, f.h, "PUT", url, `{"minutes":45}`)
	if r := f.get(t); r.Totals.PartsCents != 2500 || r.Totals.LabourCents != 4500 || r.Totals.TotalCents != 7000 {
		t.Fatalf("totals: %+v", r.Totals)
	}
}

func TestUnknownRefs(t *testing.T) {
	f := newPartsFixture(t, 1)
	if code, _ := do(t, f.h, "POST", "/api/repairs/nope/parts", `{"partId":"x","quantity":1}`); code != 404 {
		t.Fatal(code)
	}
	if code, _ := do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/parts", `{"partId":"nope","quantity":1}`); code != 404 {
		t.Fatal(code)
	}
	if code, _ := do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/parts", `{"partId":"x","quantity":1.5}`); code != 400 {
		t.Fatal(code)
	}
	if code, _ := do(t, f.h, "PATCH", "/api/repairs/"+f.repair.ID+"/parts/nope", `{"quantity":1}`); code != 404 {
		t.Fatal(code)
	}
}

func TestConcurrentLastPiece(t *testing.T) {
	h, s, b := repairFixture(t)
	p, _ := s.CreatePart(Part{SKU: "LAST", Name: "Last", PriceCents: 100, Stock: 1})
	const n = 8
	var wg sync.WaitGroup
	codes := make([]int, n)
	for i := 0; i < n; i++ {
		r := mkRepair(t, h, b.ID, "")
		wg.Add(1)
		go func(i int, id string) {
			defer wg.Done()
			codes[i], _ = do(t, h, "POST", "/api/repairs/"+id+"/parts", fmt.Sprintf(`{"partId":%q,"quantity":1}`, p.ID))
		}(i, r.ID)
	}
	wg.Wait()
	ok := 0
	for _, c := range codes {
		if c == 201 {
			ok++
		} else if c != 409 {
			t.Fatalf("code %d", c)
		}
	}
	if got, _ := s.GetPart(p.ID); ok != 1 || got.Stock != 0 {
		t.Fatalf("ok=%d stock=%d", ok, got.Stock)
	}
}

// Every change of parts and labour needs If-Match; a refused one changes nothing.
func TestRepairPartsLabourIfMatch(t *testing.T) {
	f := newPartsFixture(t, 10)
	id := f.repair.ID
	_, line, _ := doHdr(t, f.h, "POST", "/api/repairs/"+id+"/parts", `{"partId":"`+f.part.ID+`","quantity":1}`,
		map[string]string{"If-Match": getETag(t, f.h, id)})
	lineID := decode[RepairWithHistory](t, line).Parts[0].ID
	stale := getETag(t, f.h, id)
	if code, _, _ := doHdr(t, f.h, "PUT", "/api/repairs/"+id+"/labour", `{"minutes":15}`, map[string]string{"If-Match": stale}); code != 200 {
		t.Fatalf("labour: %d", code)
	}
	cur := getETag(t, f.h, id)
	if cur == stale {
		t.Fatal("labour change did not change the ETag")
	}
	calls := []struct{ method, path, body string }{
		{"POST", "/parts", `{"partId":"` + f.part.ID + `","quantity":1}`},
		{"PATCH", "/parts/" + lineID, `{"quantity":3}`},
		{"DELETE", "/parts/" + lineID, ``},
		{"PUT", "/labour", `{"minutes":30}`},
	}
	for _, c := range calls {
		before, _ := snapshot(t, f.h, id)
		stockBefore := f.stock(t)
		code, b, _ := doHdr(t, f.h, c.method, "/api/repairs/"+id+c.path, c.body, nil)
		if code != 428 {
			t.Errorf("%s %s without If-Match: %d %s", c.method, c.path, code, b)
		}
		code, b, hd := doHdr(t, f.h, c.method, "/api/repairs/"+id+c.path, c.body, map[string]string{"If-Match": stale})
		if code != 412 {
			t.Errorf("%s %s stale: %d %s", c.method, c.path, code, b)
		}
		if hd.Get("ETag") != cur {
			t.Errorf("%s %s: 412 ETag %q, want %q", c.method, c.path, hd.Get("ETag"), cur)
		}
		if string(b) != before {
			t.Errorf("%s %s: 412 body differs from GET", c.method, c.path)
		}
		if after, e := snapshot(t, f.h, id); after != before || e != cur || f.stock(t) != stockBefore {
			t.Errorf("%s %s: refused request changed the repair or stock", c.method, c.path)
		}
	}
	if code, _, _ := doHdr(t, f.h, "PUT", "/api/repairs/nope/labour", `{"minutes":15}`, nil); code != 404 {
		t.Errorf("unknown id: %d", code)
	}
}
