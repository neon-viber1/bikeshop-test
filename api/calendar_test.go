package main

import (
	"testing"
	"time"
)

func TestOpenDays(t *testing.T) {
	cases := []struct {
		date string
		open bool
	}{
		{"2026-10-26", true},  // Monday
		{"2026-10-30", true},  // Friday
		{"2026-10-31", true},  // Saturday, last day before winter
		{"2026-11-01", false}, // Sunday
		{"2026-11-02", true},  // Monday in winter
		{"2026-11-07", false}, // first winter Saturday
		{"2026-12-26", false},
		{"2027-01-02", false},
		{"2027-01-09", false},
		{"2027-02-27", false}, // last Saturday of February
		{"2027-02-28", false}, // Sunday
		{"2027-03-06", true},  // first Saturday of March
		{"2027-06-12", true},
		{"2028-02-26", false}, // leap year
		{"2028-02-29", true},  // Tuesday, last day of February but not a Saturday
		{"2028-03-04", true},
		{"2027-06-13", false}, // Sunday
	}
	for _, c := range cases {
		d, err := parseDate(c.date)
		if err != nil {
			t.Fatal(err)
		}
		if got := isOpenDay(d); got != c.open {
			t.Errorf("%s (%s): open = %v, want %v", c.date, d.Weekday(), got, c.open)
		}
	}
}

func TestWeekStartAndParse(t *testing.T) {
	d, _ := parseDate("2026-12-20") // Sunday
	if got := weekStart(d).Format(dateLayout); got != "2026-12-14" {
		t.Errorf("weekStart = %s", got)
	}
	d, _ = parseDate("2026-12-14")
	if got := weekStart(d).Format(dateLayout); got != "2026-12-14" {
		t.Errorf("weekStart monday = %s", got)
	}
	for _, bad := range []string{"", "2026-13-01", "2026-02-30", "26-01-01", "2026-1-1", "x"} {
		if _, err := parseDate(bad); err == nil {
			t.Errorf("%q should be invalid", bad)
		}
	}
	// 23:30 UTC on 2026-12-15 is already 2026-12-16 in Amsterdam
	if got := today(time.Date(2026, 12, 15, 23, 30, 0, 0, time.UTC)).Format(dateLayout); got != "2026-12-16" {
		t.Errorf("today = %s", got)
	}
}
