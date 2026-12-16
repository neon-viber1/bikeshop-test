package main

import (
	"math"
	"testing"
	"time"
)

func ams(y int, m time.Month, d, h, mi int) time.Time {
	return time.Date(y, m, d, h, mi, 0, 0, workshopZone)
}

func TestIsOpenDay(t *testing.T) {
	cases := []struct {
		name string
		day  time.Time
		open bool
	}{
		{"sunday summer", ams(2026, 6, 7, 12, 0), false},
		{"sunday winter", ams(2026, 1, 4, 12, 0), false},
		{"monday", ams(2026, 6, 1, 12, 0), true},
		{"friday", ams(2026, 6, 5, 12, 0), true},
		{"saturday march", ams(2026, 3, 7, 12, 0), true},
		{"saturday october", ams(2026, 10, 31, 12, 0), true},
		{"saturday 1 november", ams(2025, 11, 1, 12, 0), false},
		{"saturday december", ams(2025, 12, 6, 12, 0), false},
		{"saturday january", ams(2026, 1, 3, 12, 0), false},
		{"last saturday of february 2026", ams(2026, 2, 28, 12, 0), false},
		{"saturday 29 february 2028", ams(2028, 2, 29, 12, 0), true}, // 29 Feb 2028 is a Tuesday
		{"saturday 26 february 2028", ams(2028, 2, 26, 12, 0), true}, // Saturday check below
		{"saturday 1 march 2025", ams(2025, 3, 1, 12, 0), true},
		{"utc time that is already sunday in amsterdam", time.Date(2026, 6, 6, 22, 30, 0, 0, time.UTC), false},
	}
	// fix up the two leap-year rows to real weekdays
	cases[10].day = ams(2028, 2, 26, 12, 0) // Saturday
	cases[10].open = false
	cases[10].name = "saturday 26 february 2028"
	cases[11] = struct {
		name string
		day  time.Time
		open bool
	}{"tuesday 29 february 2028", ams(2028, 2, 29, 12, 0), true}
	for _, c := range cases {
		if got := IsOpenDay(c.day); got != c.open {
			t.Errorf("%s: IsOpenDay = %v, want %v", c.name, got, c.open)
		}
	}
}

func TestOpenDuration(t *testing.T) {
	h := time.Hour
	cases := []struct {
		name     string
		from, to time.Time
		want     time.Duration
	}{
		{"friday to monday", ams(2026, 6, 5, 12, 0), ams(2026, 6, 8, 12, 0), 48 * h},
		{"across a sunday", ams(2026, 6, 6, 18, 0), ams(2026, 6, 8, 6, 0), 12 * h},
		{"entirely on a sunday", ams(2026, 6, 7, 9, 0), ams(2026, 6, 7, 17, 0), 0},
		{"to before from", ams(2026, 6, 2, 9, 0), ams(2026, 6, 1, 9, 0), 0},
		{"winter saturday and sunday", ams(2026, 1, 9, 12, 0), ams(2026, 1, 12, 12, 0), 24 * h},
		{"summer saturday counts", ams(2026, 6, 5, 12, 0), ams(2026, 6, 8, 12, 0), 48 * h},
		{"spring forward week", ams(2026, 3, 27, 12, 0), ams(2026, 3, 30, 12, 0), 24*h + 12*h - 1*h + 12*h - 12*h + 0}, // fixed below
		{"autumn back day is 25h", ams(2026, 10, 24, 0, 0), ams(2026, 10, 26, 0, 0), 24 * h},                           // Sat open, Sun closed
		{"autumn back Monday-Tuesday normal", ams(2026, 10, 26, 0, 0), ams(2026, 10, 27, 0, 0), 24 * h},
	}
	// Friday 27 Mar 12:00 -> Monday 30 Mar 12:00 CEST: Fri 12h + Sat 24h + Sun closed
	// + Mon 12h, but the clock change on Sunday 29 Mar is on a closed day: 48h.
	cases[6].want = 48 * h
	for _, c := range cases {
		if got := OpenDuration(c.from, c.to); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
	// A clock-change day that is open would be 23 or 25 hours long: use a Saturday
	// in a zone-change era is not possible, so check the real length of the Sunday itself
	// via the day arithmetic: Monday 30 Mar 00:00 to Tue 31 Mar 00:00 is 24h.
	if got := OpenDuration(ams(2026, 3, 30, 0, 0), ams(2026, 3, 31, 0, 0)); got != 24*h {
		t.Errorf("monday after clock change: %v", got)
	}
}

type repairSpec struct {
	created time.Time
	changes []StatusChange
}

func reportStore(now time.Time, specs ...repairSpec) *Store {
	s := NewStore()
	s.now = func() time.Time { return now }
	for i, sp := range specs {
		id := string(rune('a' + i))
		s.repairs[id] = Repair{ID: id, CreatedAt: sp.created}
		s.histories[id] = sp.changes
	}
	return s
}

func chg(from, to string, at time.Time) StatusChange { return StatusChange{From: from, To: to, At: at} }

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

// 2026-06-17 is a Wednesday.
var reportNow = ams(2026, 6, 17, 12, 0)

func TestTurnaroundEmpty(t *testing.T) {
	r := reportStore(reportNow).TurnaroundReport()
	if len(r.Weeks) != 12 || r.TotalRepairs != 0 || r.LongestStatus != nil {
		t.Fatalf("unexpected: %+v", r)
	}
	for _, w := range r.Weeks {
		if w.AverageDays != nil || w.Repairs != 0 {
			t.Fatalf("week should have no data: %+v", w)
		}
	}
	if r.Weeks[11].Start != "2026-06-15" || r.Weeks[11].End != "2026-06-21" || r.Weeks[0].Start != "2026-03-30" {
		t.Fatalf("weeks: first %+v last %+v", r.Weeks[0], r.Weeks[11])
	}
	if len(r.Steps) != 4 || r.Steps[0].Status != "received" || r.Steps[3].Status != "in_repair" {
		t.Fatalf("steps: %+v", r.Steps)
	}
	for _, st := range r.Steps {
		if st.Longest || st.AverageDays != 0 {
			t.Fatalf("step flagged: %+v", st)
		}
	}
}

func TestTurnaroundCounting(t *testing.T) {
	mon := ams(2026, 6, 15, 9, 0)
	flow := func(created time.Time, steps ...StatusChange) repairSpec { return repairSpec{created, steps} }
	cases := []struct {
		name     string
		spec     repairSpec
		wantWeek int // -1 = excluded
		wantDays float64
	}{
		{"ready this week", flow(mon, chg("received", "diagnosed", mon.Add(24*time.Hour)), chg("diagnosed", "in_repair", mon.Add(36*time.Hour)), chg("in_repair", "ready", mon.Add(48*time.Hour))), 11, 2},
		{"ready sunday 23:30 is previous week", flow(ams(2026, 6, 8, 9, 0), chg("received", "ready", ams(2026, 6, 14, 23, 30))), 10, -1},
		{"ready monday 00:30 is next week", flow(ams(2026, 6, 8, 9, 0), chg("received", "ready", ams(2026, 6, 15, 0, 30))), 11, -1},
		{"before the window", flow(ams(2026, 3, 1, 9, 0), chg("received", "ready", ams(2026, 3, 29, 23, 59))), -1, 0},
		{"cancelled before ready", flow(mon, chg("received", "cancelled", mon.Add(time.Hour))), -1, 0},
		{"ready then cancelled", flow(mon, chg("received", "ready", mon.Add(24*time.Hour)), chg("ready", "cancelled", mon.Add(30*time.Hour))), 11, 1},
	}
	for _, c := range cases {
		r := reportStore(reportNow, c.spec).TurnaroundReport()
		if c.wantWeek < 0 {
			if r.TotalRepairs != 0 && c.name != "ready sunday 23:30 is previous week" {
				t.Errorf("%s: counted", c.name)
			}
			if c.wantDays == 0 && r.TotalRepairs != 0 {
				t.Errorf("%s: counted", c.name)
			}
			continue
		}
		if r.TotalRepairs != 1 || r.Weeks[c.wantWeek].Repairs != 1 {
			t.Errorf("%s: wrong week: %+v", c.name, r.Weeks)
			continue
		}
		if c.wantDays >= 0 && !near(*r.Weeks[c.wantWeek].AverageDays, c.wantDays) {
			t.Errorf("%s: avg %v want %v", c.name, *r.Weeks[c.wantWeek].AverageDays, c.wantDays)
		}
	}
}

func TestTurnaroundWeekBoundaryIsSundayMidnight(t *testing.T) {
	a := reportStore(reportNow, repairSpec{ams(2026, 6, 8, 9, 0), []StatusChange{chg("received", "ready", ams(2026, 6, 14, 23, 30))}}).TurnaroundReport()
	if a.Weeks[10].Repairs != 1 || a.Weeks[11].Repairs != 0 {
		t.Errorf("sunday 23:30: %+v", a.Weeks[10:])
	}
	b := reportStore(reportNow, repairSpec{ams(2026, 6, 8, 9, 0), []StatusChange{chg("received", "ready", ams(2026, 6, 15, 0, 30))}}).TurnaroundReport()
	if b.Weeks[10].Repairs != 0 || b.Weeks[11].Repairs != 1 {
		t.Errorf("monday 00:30: %+v", b.Weeks[10:])
	}
}

func TestTurnaroundAverageAndSteps(t *testing.T) {
	d := 24 * time.Hour
	mon := ams(2026, 6, 15, 0, 0)
	// repair 1: 1d received, 1d diagnosed, 2d in_repair, 1d waiting, 1d in_repair again = 6d?
	// received 0-1d, diagnosed 1-2d, in_repair 2-3d, waiting 3-4d, in_repair 4-4.5d, ready at 4.5d
	r1 := repairSpec{mon.Add(-4 * d), []StatusChange{}}
	c := mon.Add(-4 * d)
	r1.changes = []StatusChange{
		chg("received", "diagnosed", c.Add(1*d)),
		chg("diagnosed", "in_repair", c.Add(2*d)),
		chg("in_repair", "waiting_for_parts", c.Add(3*d)),
		chg("waiting_for_parts", "in_repair", c.Add(4*d)),
		chg("in_repair", "ready", c.Add(4*d+12*time.Hour)),
	}
	// repair 2: created Wed 10 Jun, ready Thu 11 Jun... same week? use week of Jun 15: created Mon 15 Jun 00:00, ready Mon 15 Jun 12:00
	r2 := repairSpec{mon, []StatusChange{chg("received", "ready", mon.Add(6*time.Hour))}}
	// r1: created Thursday 11 Jun 00:00 ... that is fine (Thu..Mon includes Sunday 14 Jun closed)
	rep := reportStore(reportNow, r1, r2).TurnaroundReport()
	if rep.TotalRepairs != 2 {
		t.Fatalf("total %d", rep.TotalRepairs)
	}
	// r1 Thu 11 Jun 00:00 -> Mon 15 Jun 12:00 minus Sunday 14 = 3.5d... compute: 4.5d - 1d (Sunday) = 3.5d
	want := (3.5 + 0.25) / 2
	if got := *rep.Weeks[11].AverageDays; !near(got, want) || rep.Weeks[11].Repairs != 2 {
		t.Errorf("average %v want %v", got, want)
	}
	// r1 per step: received Thu 1d, diagnosed Fri 1d, in_repair Sat 1d, waiting Sun 0 (closed),
	// in_repair Mon 0.5d => in_repair 1.5d. r2: received 0.5d.
	got := map[string]float64{}
	for _, s := range rep.Steps {
		got[s.Status] = s.AverageDays
	}
	exp := map[string]float64{"received": (1 + 0.25) / 2, "diagnosed": 0.5, "waiting_for_parts": 0, "in_repair": 0.75}
	for k, v := range exp {
		if !near(got[k], v) {
			t.Errorf("step %s = %v want %v", k, got[k], v)
		}
	}
	if rep.LongestStatus == nil || *rep.LongestStatus != "in_repair" {
		t.Errorf("longest: %v", rep.LongestStatus)
	}
	flagged := 0
	for _, s := range rep.Steps {
		if s.Longest {
			flagged++
		}
	}
	if flagged != 1 {
		t.Errorf("flagged %d", flagged)
	}
}

func TestTurnaroundSumsRepeatedVisitsAndTies(t *testing.T) {
	d := 24 * time.Hour
	c := ams(2026, 6, 15, 0, 0) // Monday
	rep := reportStore(reportNow, repairSpec{c, []StatusChange{
		chg("received", "in_repair", c),
		chg("in_repair", "waiting_for_parts", c.Add(1*d)),
		chg("waiting_for_parts", "in_repair", c.Add(2*d)),
		chg("in_repair", "ready", c.Add(3*d)),
	}}).TurnaroundReport()
	for _, s := range rep.Steps {
		switch s.Status {
		case "in_repair":
			if !near(s.AverageDays, 2) || !s.Longest {
				t.Errorf("in_repair %+v", s)
			}
		case "waiting_for_parts":
			if !near(s.AverageDays, 1) || s.Longest {
				t.Errorf("waiting %+v", s)
			}
		}
	}
	// a tie flags every tied step
	tie := reportStore(reportNow, repairSpec{c, []StatusChange{
		chg("received", "diagnosed", c.Add(1*d)),
		chg("diagnosed", "in_repair", c.Add(2*d)),
		chg("in_repair", "ready", c.Add(3*d)),
	}}).TurnaroundReport()
	n := 0
	for _, s := range tie.Steps {
		if s.Longest {
			n++
		}
	}
	if n != 3 {
		t.Errorf("tie flagged %d", n)
	}
}
