package main

import (
	"fmt"
	"net/http"
	"sync"
	"testing"
)

const (
	winterSat = "2027-01-09"
	openMon   = "2027-06-07"
	openSat   = "2027-06-12"
	openSun   = "2027-06-13"
)

type planFx struct {
	h    http.Handler
	bike Bike
}

func newPlanFx(t *testing.T) planFx {
	h, _, b := repairFixture(t)
	return planFx{h: h, bike: b}
}

func (f planFx) repair(t *testing.T, urgent bool) Repair {
	t.Helper()
	code, b := do(t, f.h, "POST", "/api/repairs", fmt.Sprintf(`{"bikeId":%q,"description":"Fix","urgent":%v}`, f.bike.ID, urgent))
	if code != 201 {
		t.Fatalf("create: %d %s", code, b)
	}
	return decode[Repair](t, b)
}

func (f planFx) plan(t *testing.T, id, mech, date string, hours float64) (int, []byte) {
	t.Helper()
	code, b, _ := doHdr(t, f.h, "PUT", "/api/repairs/"+id+"/plan",
		fmt.Sprintf(`{"mechanicId":%q,"date":%q,"hours":%g}`, mech, date, hours), map[string]string{"If-Match": getETag(t, f.h, id)})
	return code, b
}

func (f planFx) cell(t *testing.T, mech, date, week string) MechanicDay {
	t.Helper()
	code, b := do(t, f.h, "GET", "/api/planning?week="+week, "")
	if code != 200 {
		t.Fatalf("planning: %d %s", code, b)
	}
	for _, m := range decode[PlanningWeek](t, b).Mechanics {
		if m.ID == mech {
			for _, d := range m.Days {
				if d.Date == date {
					return d
				}
			}
		}
	}
	t.Fatalf("no cell %s %s", mech, date)
	return MechanicDay{}
}

func TestPlanExactlyEightAllowedMoreRefused(t *testing.T) {
	f := newPlanFx(t)
	a, b, c := f.repair(t, false), f.repair(t, false), f.repair(t, false)
	if code, body := f.plan(t, a.ID, "mech-1", openMon, 5); code != 200 {
		t.Fatalf("5h: %d %s", code, body)
	}
	if code, body := f.plan(t, b.ID, "mech-1", openMon, 3); code != 200 {
		t.Fatalf("exactly 8h: %d %s", code, body)
	}
	code, body := f.plan(t, c.ID, "mech-1", openMon, 0.25)
	wantErr(t, code, body, 409, "hours")
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 8 || len(cell.Entries) != 2 || cell.OverBooked {
		t.Fatalf("cell = %+v", cell)
	}
	// other mechanic and other day are free
	if code, _ := f.plan(t, c.ID, "mech-2", openMon, 8); code != 200 {
		t.Fatalf("other mechanic: %d", code)
	}
}

func TestPlanSingleOverEightRefusedNothingChanged(t *testing.T) {
	f := newPlanFx(t)
	a := f.repair(t, false)
	code, body := f.plan(t, a.ID, "mech-1", openMon, 8.25)
	wantErr(t, code, body, 409, "hours")
	got, _ := f.get(t, a.ID)
	if got.MechanicID != "" || got.Plan != nil || getETag(t, f.h, a.ID) != `"1"` {
		t.Fatalf("changed: %+v", got)
	}
}

func (f planFx) get(t *testing.T, id string) (RepairWithHistory, int) {
	t.Helper()
	code, b := do(t, f.h, "GET", "/api/repairs/"+id, "")
	return decode[RepairWithHistory](t, b), code
}

func TestPlanSixPlusThreeRefused(t *testing.T) {
	f := newPlanFx(t)
	a, b := f.repair(t, false), f.repair(t, false)
	f.plan(t, a.ID, "mech-1", openMon, 6)
	code, body := f.plan(t, b.ID, "mech-1", openMon, 3)
	wantErr(t, code, body, 409, "hours")
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 6 {
		t.Fatalf("cell = %+v", cell)
	}
}

func TestUrgentAcceptedOnFullDayThenDayIsClosedForNonUrgent(t *testing.T) {
	f := newPlanFx(t)
	a, u, n := f.repair(t, false), f.repair(t, true), f.repair(t, false)
	f.plan(t, a.ID, "mech-1", openMon, 8)
	if code, body := f.plan(t, u.ID, "mech-1", openMon, 2); code != 200 {
		t.Fatalf("urgent: %d %s", code, body)
	}
	cell := f.cell(t, "mech-1", openMon, openMon)
	if cell.PlannedHours != 10 || !cell.OverBooked || len(cell.Entries) != 2 {
		t.Fatalf("cell = %+v", cell)
	}
	code, body := f.plan(t, n.ID, "mech-1", openMon, 0.25)
	wantErr(t, code, body, 409, "hours")
	// the earlier plan did not move
	if got, _ := f.get(t, a.ID); got.Plan == nil || got.Plan.Date != openMon || got.Plan.Hours != 8 {
		t.Fatalf("plan moved: %+v", got.Plan)
	}
	// stopping being urgent keeps the planning
	code, body = do(t, f.h, "PATCH", "/api/repairs/"+u.ID+"/urgent", `{"urgent":false}`)
	_ = body
	if code != 428 {
		t.Fatalf("urgent without If-Match: %d", code)
	}
	code, _, _ = doHdr(t, f.h, "PATCH", "/api/repairs/"+u.ID+"/urgent", `{"urgent":false}`, map[string]string{"If-Match": getETag(t, f.h, u.ID)})
	if code != 200 {
		t.Fatalf("patch urgent: %d", code)
	}
	if got, _ := f.get(t, u.ID); got.Urgent || got.Plan == nil || got.Plan.Hours != 2 || got.MechanicID != "mech-1" {
		t.Fatalf("after un-urgent: %+v", got)
	}
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 10 || !cell.OverBooked {
		t.Fatalf("cell = %+v", cell)
	}
}

func TestClosedDaysRefuseEverything(t *testing.T) {
	f := newPlanFx(t)
	for _, urgent := range []bool{false, true} {
		r := f.repair(t, urgent)
		for _, d := range []string{winterSat, openSun, "2026-11-07", "2027-02-27", "2028-02-26"} {
			code, body := f.plan(t, r.ID, "mech-1", d, 1)
			wantErr(t, code, body, 409, "date")
		}
		if code, body := f.plan(t, r.ID, "mech-1", openSat, 1); code != 200 {
			t.Fatalf("summer saturday urgent=%v: %d %s", urgent, code, body)
		}
	}
	if code, _ := f.plan(t, f.repair(t, false).ID, "mech-1", "2026-10-31", 1); code != 200 {
		t.Fatalf("31 October")
	}
	if code, _ := f.plan(t, f.repair(t, false).ID, "mech-1", "2027-03-06", 1); code != 200 {
		t.Fatalf("6 March")
	}
}

func TestPlanAssignsMechanicAndReplanExcludesOwnHours(t *testing.T) {
	f := newPlanFx(t)
	a := f.repair(t, false)
	if a.MechanicID != "" {
		t.Fatal("expected unassigned")
	}
	f.plan(t, a.ID, "mech-1", openMon, 8)
	if code, body := f.plan(t, a.ID, "mech-1", openMon, 7); code != 200 {
		t.Fatalf("replan same day: %d %s", code, body)
	}
	if code, _ := f.plan(t, a.ID, "mech-2", "2027-06-08", 4); code != 200 {
		t.Fatal("move to mech-2")
	}
	got, _ := f.get(t, a.ID)
	if got.MechanicID != "mech-2" || got.Plan == nil || got.Plan.MechanicID != "mech-2" || got.Plan.Date != "2027-06-08" {
		t.Fatalf("got %+v", got)
	}
	if cell := f.cell(t, "mech-1", openMon, openMon); len(cell.Entries) != 0 {
		t.Fatalf("old plan stayed: %+v", cell)
	}
	code, _, _ := doHdr(t, f.h, "DELETE", "/api/repairs/"+a.ID+"/plan", "", map[string]string{"If-Match": getETag(t, f.h, a.ID)})
	if got, _ := f.get(t, a.ID); code != 200 || got.Plan != nil || got.MechanicID != "mech-2" {
		t.Fatalf("unplan: %d %+v", code, got)
	}
}

func TestPlanCheckOrder(t *testing.T) {
	f := newPlanFx(t)
	a := f.repair(t, false)
	body := fmt.Sprintf(`{"mechanicId":"mech-1","date":%q,"hours":2}`, openMon)
	url := "/api/repairs/" + a.ID + "/plan"
	if code, _ := do(t, f.h, "PUT", "/api/repairs/nope/plan", body); code != 404 {
		t.Fatalf("unknown repair: %d", code)
	}
	if code, _, _ := doHdr(t, f.h, "PUT", url, `{"mechanicId":"zzz","date":"2027-06-07","hours":2}`, nil); code != 404 {
		t.Fatalf("unknown mechanic: %d", code)
	}
	code, b, _ := doHdr(t, f.h, "PUT", url, `{"mechanicId":"mech-1","date":"07-06-2027","hours":2}`, nil)
	wantErr(t, code, b, 400, "date")
	for _, h := range []string{"0", "-1", "25", "1.1"} {
		code, b, _ = doHdr(t, f.h, "PUT", url, fmt.Sprintf(`{"mechanicId":"mech-1","date":%q,"hours":%s}`, openMon, h), nil)
		wantErr(t, code, b, 400, "hours")
	}
	// closed day without If-Match: 428 comes before 409
	code, b, _ = doHdr(t, f.h, "PUT", url, fmt.Sprintf(`{"mechanicId":"mech-1","date":%q,"hours":2}`, winterSat), nil)
	wantErr(t, code, b, 428, "If-Match")
	code, b, _ = doHdr(t, f.h, "PUT", url, fmt.Sprintf(`{"mechanicId":"mech-1","date":%q,"hours":2}`, winterSat), map[string]string{"If-Match": `"99"`})
	if code != 412 {
		t.Fatalf("stale: %d %s", code, b)
	}
	if getETag(t, f.h, a.ID) != `"1"` {
		t.Fatal("refusals changed the repair")
	}
}

func TestPlanningWeekShape(t *testing.T) {
	f := newPlanFx(t)
	code, b := do(t, f.h, "GET", "/api/planning?week=2027-01-06", "")
	if code != 200 {
		t.Fatal(code)
	}
	w := decode[PlanningWeek](t, b)
	if w.WeekStart != "2027-01-04" || len(w.Days) != 6 || w.Days[0].Weekday != "Monday" || w.Days[5].Weekday != "Saturday" || w.Days[5].Open || !w.Days[4].Open {
		t.Fatalf("week = %+v", w.Days)
	}
	if len(w.Mechanics) != 2 || len(w.Mechanics[0].Days) != 6 {
		t.Fatalf("mechanics = %+v", w.Mechanics)
	}
	code, b = do(t, f.h, "GET", "/api/planning?week=bad", "")
	wantErr(t, code, b, 400, "week")
	if code, _ := do(t, f.h, "GET", "/api/planning", ""); code != 200 {
		t.Fatal("default week")
	}
}

func TestPlanCompletedRepairRefused(t *testing.T) {
	f := newPlanFx(t)
	a := f.repair(t, false)
	patchStatus(t, f.h, a.ID, "cancelled")
	code, b := f.plan(t, a.ID, "mech-1", openMon, 1)
	wantErr(t, code, b, 409, "status")
}

func TestConcurrentPlanningNeverExceedsEight(t *testing.T) {
	f := newPlanFx(t)
	var ids []string
	for i := 0; i < 20; i++ {
		ids = append(ids, f.repair(t, false).ID)
	}
	var wg sync.WaitGroup
	for _, id := range ids {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			_, _, _ = doHdr(t, f.h, "PUT", "/api/repairs/"+id+"/plan",
				fmt.Sprintf(`{"mechanicId":"mech-1","date":%q,"hours":1}`, openMon), map[string]string{"If-Match": "*"})
		}(id)
	}
	wg.Wait()
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 8 || cell.OverBooked {
		t.Fatalf("cell = %+v", cell)
	}
}

func TestCancelledAndCollectedRepairsStopCounting(t *testing.T) {
	f := newPlanFx(t)
	a, b, c := f.repair(t, false), f.repair(t, false), f.repair(t, false)
	if code, body := f.plan(t, a.ID, "mech-1", openMon, 8); code != 200 {
		t.Fatalf("plan: %d %s", code, body)
	}
	if code, _ := f.plan(t, b.ID, "mech-1", openMon, 1); code != 409 {
		t.Fatalf("full day: %d", code)
	}
	patchStatus(t, f.h, a.ID, "cancelled")
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 0 || len(cell.Entries) != 0 || cell.OverBooked {
		t.Fatalf("cancelled plan still counts: %+v", cell)
	}
	if code, body := f.plan(t, b.ID, "mech-1", openMon, 8); code != 200 {
		t.Fatalf("after cancel: %d %s", code, body)
	}
	for _, st := range []string{"diagnosed", "in_repair", "ready", "collected"} {
		if code, body := patchStatus(t, f.h, b.ID, st); code != 200 {
			t.Fatalf("%s: %d %s", st, code, body)
		}
	}
	if cell := f.cell(t, "mech-1", openMon, openMon); cell.PlannedHours != 0 || len(cell.Entries) != 0 {
		t.Fatalf("collected plan still counts: %+v", cell)
	}
	if code, _ := f.plan(t, c.ID, "mech-1", openMon, 8); code != 200 {
		t.Fatal("day should be free")
	}
}
