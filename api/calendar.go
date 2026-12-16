package main

import (
	"time"
	_ "time/tzdata" // the opening calendar works without system zone files
)

// workshopZone is the zone in which the workshop's days are counted.
var workshopZone = func() *time.Location {
	loc, err := time.LoadLocation("Europe/Amsterdam")
	if err != nil {
		panic(err)
	}
	return loc
}()

// IsOpenDay reports whether the workshop is open on the Amsterdam calendar
// day that contains d. The workshop is closed every Sunday and, from
// 1 November up to and including the last day of February, on Saturdays.
// Public holidays are not taken into account.
func IsOpenDay(d time.Time) bool {
	d = d.In(workshopZone)
	switch d.Weekday() {
	case time.Sunday:
		return false
	case time.Saturday:
		switch d.Month() {
		case time.November, time.December, time.January, time.February:
			return false
		}
	}
	return true
}

// OpenDuration returns the time between from and to that falls on open
// days (see IsOpenDay). Days are Amsterdam calendar days, so a day of 23 or
// 25 hours around a clock change counts its real length.
func OpenDuration(from, to time.Time) time.Duration {
	if !to.After(from) {
		return 0
	}
	from, to = from.In(workshopZone), to.In(workshopZone)
	var total time.Duration
	y, m, d := from.Date()
	day := time.Date(y, m, d, 0, 0, 0, 0, workshopZone)
	for day.Before(to) {
		next := time.Date(day.Year(), day.Month(), day.Day()+1, 0, 0, 0, 0, workshopZone)
		if IsOpenDay(day) {
			start, end := day, next
			if from.After(start) {
				start = from
			}
			if to.Before(end) {
				end = to
			}
			if end.After(start) {
				total += end.Sub(start)
			}
		}
		day = next
	}
	return total
}
