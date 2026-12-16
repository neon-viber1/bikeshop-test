package main

import (
	"fmt"
	"time"
)

// The workshop calendar is kept here, in one place, so the planning (and any
// report that needs opening days) uses the same rule: open Monday to Saturday,
// always closed on Sunday, closed on Saturdays from 1 November up to and
// including the last day of February. Public holidays are not taken into
// account. Dates are plain calendar dates (YYYY-MM-DD) in Europe/Amsterdam.

const dateLayout = "2006-01-02"

var workshopLocation = loadWorkshopLocation()

func loadWorkshopLocation() *time.Location {
	loc, err := time.LoadLocation("Europe/Amsterdam")
	if err != nil {
		// zone data missing: fall back to a fixed CET offset rather than crash
		return time.FixedZone("CET", 3600)
	}
	return loc
}

// parseDate parses a plain YYYY-MM-DD calendar date.
func parseDate(s string) (time.Time, error) {
	t, err := time.ParseInLocation(dateLayout, s, workshopLocation)
	if err != nil || t.Format(dateLayout) != s {
		return time.Time{}, fmt.Errorf("date must be in the form YYYY-MM-DD")
	}
	return t, nil
}

// isWinter reports whether the month is in winter: November up to and
// including February.
func isWinter(m time.Month) bool {
	return m == time.November || m == time.December || m == time.January || m == time.February
}

// closedReason returns why the workshop is closed on the date, or "" when open.
func closedReason(d time.Time) string {
	switch d.Weekday() {
	case time.Sunday:
		return "Closed on Sundays"
	case time.Saturday:
		if isWinter(d.Month()) {
			return "Closed on Saturdays in winter"
		}
	}
	return ""
}

// isOpenDay reports whether the workshop is open on the date.
func isOpenDay(d time.Time) bool { return closedReason(d) == "" }

// weekStart returns the Monday of the week containing the date.
func weekStart(d time.Time) time.Time {
	back := (int(d.Weekday()) + 6) % 7
	return time.Date(d.Year(), d.Month(), d.Day()-back, 0, 0, 0, 0, workshopLocation)
}

// today returns the current calendar date in Europe/Amsterdam.
func today(now time.Time) time.Time {
	n := now.In(workshopLocation)
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, workshopLocation)
}
