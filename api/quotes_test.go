package main

import (
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
)

type quoteFixture struct {
	h      http.Handler
	s      *Store
	repair Repair
	bikeID string
}

func newQuoteFixture(t *testing.T) quoteFixture {
	t.Helper()
	h, s, b := repairFixture(t)
	return quoteFixture{h: h, s: s, repair: mkRepair(t, h, b.ID, ""), bikeID: b.ID}
}

func (f quoteFixture) part(t *testing.T, sku string, price int64) Part {
	t.Helper()
	p, err := f.s.CreatePart(Part{SKU: sku, Name: "Part " + sku, PriceCents: price, Stock: 100})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func (f quoteFixture) add(t *testing.T, p Part, qty int) RepairWithHistory {
	t.Helper()
	code, b := do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/parts", fmt.Sprintf(`{"partId":%q,"quantity":%d}`, p.ID, qty))
	if code != 201 && code != 200 {
		t.Fatalf("add part: %d %s", code, b)
	}
	return decode[RepairWithHistory](t, b)
}

func (f quoteFixture) labour(t *testing.T, minutes int) {
	t.Helper()
	if code, b := do(t, f.h, "PUT", "/api/repairs/"+f.repair.ID+"/labour", fmt.Sprintf(`{"minutes":%d}`, minutes)); code != 200 {
		t.Fatalf("labour: %d %s", code, b)
	}
}

func (f quoteFixture) quote(t *testing.T) QuoteInfo {
	t.Helper()
	code, b := do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/quote", "")
	if code != 201 {
		t.Fatalf("create quote: %d %s", code, b)
	}
	return decode[QuoteInfo](t, b)
}

func (f quoteFixture) decide(t *testing.T, code, decision, remark string) (int, []byte) {
	return do(t, f.h, "POST", "/api/quotes/"+code+"/decision", fmt.Sprintf(`{"decision":%q,"remark":%q}`, decision, remark))
}

func (f quoteFixture) toInRepair(t *testing.T) (int, []byte) {
	t.Helper()
	if f.get(t).Status == StatusReceived {
		if code, b := patchStatus(t, f.h, f.repair.ID, StatusDiagnosed); code != 200 {
			t.Fatalf("diagnosed: %d %s", code, b)
		}
	}
	return patchStatus(t, f.h, f.repair.ID, StatusInRepair)
}

func (f quoteFixture) get(t *testing.T) RepairWithHistory {
	t.Helper()
	_, b := do(t, f.h, "GET", "/api/repairs/"+f.repair.ID, "")
	return decode[RepairWithHistory](t, b)
}

func TestVATRounding(t *testing.T) {
	for _, c := range []struct{ sub, vat int64 }{{0, 0}, {1, 0}, {2, 0}, {3, 1}, {50, 11}, {100, 21}, {150, 32}, {9917, 2083}, {8264, 1735}, {8265, 1736}} {
		if got := vatOf(c.sub); got != c.vat {
			t.Errorf("vatOf(%d) = %d, want %d", c.sub, got, c.vat)
		}
	}
}

func TestQuoteTotals(t *testing.T) {
	f := newQuoteFixture(t)
	p := f.part(t, "A", 1250)
	f.add(t, p, 3)  // 3750
	f.labour(t, 30) // 3000
	q := f.quote(t)
	if q.PartsCents != 3750 || q.LabourCents != 3000 || q.SubtotalCents != 6750 || q.VATCents != 1418 || q.TotalCents != 8168 {
		t.Fatalf("totals = %+v", q)
	}
	if q.Status != QuotePending || len(q.Lines) != 1 || q.LabourMinutes != 30 {
		t.Fatalf("quote = %+v", q)
	}
	if len(q.Code) < 43 || q.Path != "/quote/"+q.Code {
		t.Fatalf("code %q path %q", q.Code, q.Path)
	}
	if got := f.get(t).Quote; got == nil || got.Code != q.Code {
		t.Fatalf("repair quote = %+v", got)
	}
}

func TestQuoteCodesAreUnique(t *testing.T) {
	f := newQuoteFixture(t)
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		c := f.quote(t).Code
		if len(c) < 43 || seen[c] {
			t.Fatalf("bad or repeated code %q", c)
		}
		seen[c] = true
	}
}

func TestNewQuoteReplacesOldLink(t *testing.T) {
	f := newQuoteFixture(t)
	old := f.quote(t)
	cur := f.quote(t)
	if code, _ := do(t, f.h, "GET", "/api/quotes/"+old.Code, ""); code != 404 {
		t.Fatalf("old code = %d", code)
	}
	if code, _ := do(t, f.h, "GET", "/api/quotes/"+cur.Code, ""); code != 200 {
		t.Fatalf("new code = %d", code)
	}
}

func TestQuoteNotFound(t *testing.T) {
	f := newQuoteFixture(t)
	for _, c := range []struct{ method, path, body string }{
		{"GET", "/api/quotes/nope", ""},
		{"POST", "/api/quotes/nope/decision", `{"decision":"approve"}`},
		{"POST", "/api/repairs/nope/quote", ""},
		{"GET", "/api/repairs/nope/quote", ""},
		{"GET", "/api/repairs/" + f.repair.ID + "/quote", ""},
	} {
		if code, b := do(t, f.h, c.method, c.path, c.body); code != 404 {
			t.Errorf("%s %s = %d %s", c.method, c.path, code, b)
		}
	}
}

func TestApprovalThreshold(t *testing.T) {
	// a subtotal of 8264 cents gives 9999 incl. VAT, 8265 gives 10001; exactly 10000 cannot be reached
	for _, c := range []struct {
		price int64
		total int64
		want  int
	}{{8264, 9999, 200}, {8265, 10001, 409}, {100, 121, 200}, {10000, 12100, 409}} {
		f := newQuoteFixture(t)
		f.add(t, f.part(t, "T", c.price), 1)
		if got := f.s.repairTotalInclVAT(f.repair.ID); got != c.total {
			t.Fatalf("total = %d, want %d", got, c.total)
		}
		code, b := f.toInRepair(t)
		if code != c.want {
			t.Errorf("price %d: status %d %s, want %d", c.price, code, b, c.want)
		}
		if code == 409 {
			if body := string(b); !strings.Contains(body, `"field":"status"`) || !strings.Contains(body, "quote approval required") {
				t.Errorf("body = %s", body)
			}
			if f.get(t).Status != StatusDiagnosed {
				t.Errorf("status changed to %s", f.get(t).Status)
			}
		}
	}
}

func TestThresholdWithLabourAndVATOnTotal(t *testing.T) {
	f := newQuoteFixture(t)
	f.labour(t, 75) // 7500 -> 9075 incl. VAT
	if code, b := f.toInRepair(t); code != 200 {
		t.Fatalf("%d %s", code, b)
	}
	f2 := newQuoteFixture(t)
	f2.labour(t, 90) // 9000 -> 10890 incl. VAT, only above the limit with VAT
	if code, _ := f2.toInRepair(t); code != 409 {
		t.Fatalf("labour 90 = %d", code)
	}
}

func TestApprovedQuoteLetsRepairThrough(t *testing.T) {
	for _, from := range []string{StatusDiagnosed, StatusWaitingForParts} {
		f := newQuoteFixture(t)
		f.add(t, f.part(t, "A", 10000), 1)
		q := f.quote(t)
		patchStatus(t, f.h, f.repair.ID, StatusDiagnosed)
		if from == StatusWaitingForParts {
			patchStatus(t, f.h, f.repair.ID, StatusWaitingForParts)
		}
		if code, _ := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 409 {
			t.Fatalf("%s: pending quote let the repair through (%d)", from, code)
		}
		if code, b := f.decide(t, q.Code, "approve", "ok"); code != 200 {
			t.Fatalf("approve: %d %s", code, b)
		}
		if code, b := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 200 {
			t.Fatalf("%s: %d %s", from, code, b)
		}
	}
}

func TestDeclinedQuoteDoesNotCount(t *testing.T) {
	f := newQuoteFixture(t)
	f.add(t, f.part(t, "A", 10000), 1)
	q := f.quote(t)
	f.decide(t, q.Code, "decline", "too expensive")
	if code, _ := f.toInRepair(t); code != 409 {
		t.Fatalf("declined quote let the repair through (%d)", code)
	}
	if got := f.get(t).Quote; got.Status != QuoteDeclined || got.Valid {
		t.Fatalf("quote = %+v", got)
	}
}

func TestEveryChangeInvalidatesApproval(t *testing.T) {
	changes := map[string]func(t *testing.T, f quoteFixture, p Part, other Part){
		"add another part": func(t *testing.T, f quoteFixture, p, o Part) { f.add(t, o, 1) },
		"add to a line":    func(t *testing.T, f quoteFixture, p, o Part) { f.add(t, p, 1) },
		"change quantity": func(t *testing.T, f quoteFixture, p, o Part) {
			id := f.get(t).Parts[0].ID
			do(t, f.h, "PATCH", "/api/repairs/"+f.repair.ID+"/parts/"+id, `{"quantity":2}`)
		},
		"remove a part": func(t *testing.T, f quoteFixture, p, o Part) {
			id := f.get(t).Parts[0].ID
			do(t, f.h, "DELETE", "/api/repairs/"+f.repair.ID+"/parts/"+id, "")
		},
		"change labour": func(t *testing.T, f quoteFixture, p, o Part) { f.labour(t, 15) },
	}
	for name, change := range changes {
		t.Run(name, func(t *testing.T) {
			f := newQuoteFixture(t)
			p, o := f.part(t, "A", 10000), f.part(t, "B", 500)
			f.add(t, p, 1)
			q := f.quote(t)
			f.decide(t, q.Code, "approve", "")
			if !f.get(t).Quote.Valid {
				t.Fatal("approval should be valid before the change")
			}
			patchStatus(t, f.h, f.repair.ID, StatusDiagnosed)
			change(t, f, p, o)
			if got := f.get(t).Quote; got.Valid || got.Current || got.Status != QuoteApproved {
				t.Fatalf("quote after change = %+v", got)
			}
			if code, _ := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 409 && f.s.repairTotalInclVAT(f.repair.ID) > approvalThresholdCents {
				t.Fatalf("outdated approval let the repair through (%d)", code)
			}
		})
	}
}

func TestOutdatedApprovalRefusedAndRestoredByRevert(t *testing.T) {
	f := newQuoteFixture(t)
	f.add(t, f.part(t, "A", 10000), 1)
	q := f.quote(t)
	f.decide(t, q.Code, "approve", "")
	patchStatus(t, f.h, f.repair.ID, StatusDiagnosed)
	f.labour(t, 15)
	if code, _ := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 409 {
		t.Fatalf("outdated = %d", code)
	}
	// the approval is for exactly this content, so restoring it makes the approval count again
	f.labour(t, 0)
	if code, b := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 200 {
		t.Fatalf("reverted = %d %s", code, b)
	}
}

func TestRepairAlreadyInRepairStays(t *testing.T) {
	f := newQuoteFixture(t)
	if code, b := f.toInRepair(t); code != 200 {
		t.Fatalf("%d %s", code, b)
	}
	f.add(t, f.part(t, "A", 50000), 1)
	if got := f.get(t); got.Status != StatusInRepair {
		t.Fatalf("status = %s", got.Status)
	}
	if code, b := patchStatus(t, f.h, f.repair.ID, StatusReady); code != 200 {
		t.Fatalf("ready: %d %s", code, b)
	}
}

func TestReenteringInRepairIsChecked(t *testing.T) {
	f := newQuoteFixture(t)
	f.toInRepair(t)
	f.add(t, f.part(t, "A", 50000), 1)
	patchStatus(t, f.h, f.repair.ID, StatusWaitingForParts)
	if code, _ := patchStatus(t, f.h, f.repair.ID, StatusInRepair); code != 409 {
		t.Fatalf("re-enter = %d", code)
	}
}

func TestDecisionIsFinal(t *testing.T) {
	f := newQuoteFixture(t)
	f.add(t, f.part(t, "A", 10000), 1)
	q := f.quote(t)
	if code, b := f.decide(t, q.Code, "decline", ""); code != 200 {
		t.Fatalf("%d %s", code, b)
	}
	for _, d := range []string{"approve", "decline"} {
		if code, _ := f.decide(t, q.Code, d, ""); code != 409 {
			t.Fatalf("second decision %s = %d", d, code)
		}
	}
	if got := decode[PublicQuote](t, mustGet(t, f.h, "/api/quotes/"+q.Code)); got.Status != QuoteDeclined {
		t.Fatalf("status = %s", got.Status)
	}
}

func mustGet(t *testing.T, h http.Handler, path string) []byte {
	t.Helper()
	code, b := do(t, h, "GET", path, "")
	if code != 200 {
		t.Fatalf("GET %s = %d %s", path, code, b)
	}
	return b
}

func TestDecisionOnOutdatedQuote(t *testing.T) {
	f := newQuoteFixture(t)
	f.add(t, f.part(t, "A", 10000), 1)
	q := f.quote(t)
	f.labour(t, 15)
	if code, _ := f.decide(t, q.Code, "approve", ""); code != 409 {
		t.Fatalf("code = %d", code)
	}
	pub := decode[PublicQuote](t, mustGet(t, f.h, "/api/quotes/"+q.Code))
	if pub.Status != QuotePending || pub.Current || pub.Open {
		t.Fatalf("public = %+v", pub)
	}
}

func TestDecisionValidation(t *testing.T) {
	f := newQuoteFixture(t)
	q := f.quote(t)
	if code, b := f.decide(t, q.Code, "maybe", ""); code != 400 || !strings.Contains(string(b), `"decision"`) {
		t.Fatalf("%d %s", code, b)
	}
	if code, b := f.decide(t, q.Code, "approve", strings.Repeat("x", 501)); code != 400 || !strings.Contains(string(b), `"remark"`) {
		t.Fatalf("%d %s", code, b)
	}
	if code, _ := do(t, f.h, "POST", "/api/quotes/"+q.Code+"/decision", "{"); code != 400 {
		t.Fatalf("bad json = %d", code)
	}
	if code, b := f.decide(t, q.Code, "approve", "  "+strings.Repeat("x", 500)+"  "); code != 200 {
		t.Fatalf("500 chars: %d %s", code, b)
	}
}

func TestNoQuoteForClosedRepair(t *testing.T) {
	f := newQuoteFixture(t)
	q := f.quote(t)
	patchStatus(t, f.h, f.repair.ID, StatusCancelled)
	if code, _ := do(t, f.h, "POST", "/api/repairs/"+f.repair.ID+"/quote", ""); code != 409 {
		t.Fatalf("create = %d", code)
	}
	if code, _ := f.decide(t, q.Code, "approve", ""); code != 409 {
		t.Fatalf("decide = %d", code)
	}
}

func TestPublicQuoteShowsOnlyThatQuote(t *testing.T) {
	h, s, b := repairFixture(t)
	owner := mkCustomer(t, h, "Zelda Secretname")
	code, body := do(t, h, "PUT", "/api/customers/"+owner.ID, `{"name":"Zelda Secretname","phone":"0699887766","email":"zelda@secret.example"}`)
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	bike := mkBike(t, h, owner.ID, "Gazelle", "Ultimate", "SECRETFRAME", "city")
	other := mkRepair(t, h, b.ID, "")
	do(t, h, "PUT", "/api/repairs/"+other.ID+"/labour", `{"minutes":15}`)
	_, rb := do(t, h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":"Chain skips"}`, bike.ID))
	mine := decode[Repair](t, rb)
	p, _ := s.CreatePart(Part{SKU: "S", Name: "Chain", PriceCents: 2500, Stock: 5})
	do(t, h, "POST", "/api/repairs/"+mine.ID+"/parts", fmt.Sprintf(`{"partId":%q,"quantity":2}`, p.ID))
	_, qb := do(t, h, "POST", "/api/repairs/"+mine.ID+"/quote", "")
	q := decode[QuoteInfo](t, qb)
	raw := string(mustGet(t, h, "/api/quotes/"+q.Code))
	for _, bad := range []string{"Zelda", "Secretname", "0699887766", "zelda@secret", "SECRETFRAME", other.ID, other.Number, mine.ID, owner.ID, bike.ID, "customerId", "bikeId", "repairId", "Fix"} {
		if strings.Contains(raw, bad) {
			t.Errorf("public quote contains %q: %s", bad, raw)
		}
	}
	for _, want := range []string{"Chain skips", "Gazelle Ultimate", mine.Number, "Chain", `"totalCents":6050`, `"vatCents":1050`} {
		if !strings.Contains(raw, want) {
			t.Errorf("public quote lacks %q: %s", want, raw)
		}
	}
}

func TestConcurrentDecisionsOnlyOneWins(t *testing.T) {
	f := newQuoteFixture(t)
	q := f.quote(t)
	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			d := "approve"
			if i%2 == 0 {
				d = "decline"
			}
			if _, err := f.s.DecideQuote(q.Code, d, ""); err == nil {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}(i)
	}
	wg.Wait()
	if ok != 1 {
		t.Fatalf("%d decisions succeeded", ok)
	}
}
