package main

import (
	"net/http"
	"time"
)

const reportWeeks = 12

// reportSteps are the statuses a repair spends time in before it is ready, in flow order.
var reportSteps = []string{StatusReceived, StatusDiagnosed, StatusWaitingForParts, StatusInRepair}

// TurnaroundWeek is one Monday-to-Sunday week of the report.
type TurnaroundWeek struct {
	Start   string `json:"start"`
	End     string `json:"end"`
	Repairs int    `json:"repairs"`
	// AverageDays is null for a week without repairs that became ready.
	AverageDays *float64 `json:"averageDays"`
}

// TurnaroundStep is the average time per repair spent in one status.
type TurnaroundStep struct {
	Status      string  `json:"status"`
	AverageDays float64 `json:"averageDays"`
	Longest     bool    `json:"longest"`
}

// TurnaroundReport is the turnaround time report.
type TurnaroundReport struct {
	Timezone      string           `json:"timezone"`
	Weeks         []TurnaroundWeek `json:"weeks"`
	Steps         []TurnaroundStep `json:"steps"`
	TotalRepairs  int              `json:"totalRepairs"`
	LongestStatus *string          `json:"longestStatus"`
}

const day24 = 24 * time.Hour

// TurnaroundReport computes the report over the last 12 weeks, the current
// week included. Turnaround runs from the creation of a repair to the moment
// it first became ready, leaving out closed days.
func (s *Store) TurnaroundReport() TurnaroundReport {
	s.mu.RLock()
	defer s.mu.RUnlock()

	now := s.now().In(workshopZone)
	y, m, d := now.Date()
	offset := (int(now.Weekday()) + 6) % 7 // days since Monday
	thisMonday := time.Date(y, m, d-offset, 0, 0, 0, 0, workshopZone)
	first := thisMonday.AddDate(0, 0, -7*(reportWeeks-1))
	bounds := make([]time.Time, reportWeeks+1)
	for i := range bounds {
		bounds[i] = first.AddDate(0, 0, 7*i)
	}

	sums := make([]time.Duration, reportWeeks)
	counts := make([]int, reportWeeks)
	stepSums := map[string]time.Duration{}
	total := 0

	for id, r := range s.repairs {
		h := s.histories[id]
		readyIdx := -1
		for i, c := range h {
			if c.To == StatusReady {
				readyIdx = i
				break
			}
		}
		if readyIdx < 0 {
			continue
		}
		readyAt := h[readyIdx].At
		week := -1
		for i := 0; i < reportWeeks; i++ {
			if !readyAt.Before(bounds[i]) && readyAt.Before(bounds[i+1]) {
				week = i
				break
			}
		}
		if week < 0 {
			continue
		}
		sums[week] += OpenDuration(r.CreatedAt, readyAt)
		counts[week]++
		total++

		status, since := StatusReceived, r.CreatedAt
		for _, c := range h[:readyIdx] {
			stepSums[status] += OpenDuration(since, c.At)
			status, since = c.To, c.At
		}
		stepSums[status] += OpenDuration(since, readyAt)
	}

	rep := TurnaroundReport{Timezone: "Europe/Amsterdam", TotalRepairs: total}
	for i := 0; i < reportWeeks; i++ {
		w := TurnaroundWeek{
			Start:   bounds[i].Format("2006-01-02"),
			End:     bounds[i].AddDate(0, 0, 6).Format("2006-01-02"),
			Repairs: counts[i],
		}
		if counts[i] > 0 {
			v := float64(sums[i]) / float64(counts[i]) / float64(day24)
			w.AverageDays = &v
		}
		rep.Weeks = append(rep.Weeks, w)
	}
	var max float64
	for _, st := range reportSteps {
		v := 0.0
		if total > 0 {
			v = float64(stepSums[st]) / float64(total) / float64(day24)
		}
		if v > max {
			max = v
		}
		rep.Steps = append(rep.Steps, TurnaroundStep{Status: st, AverageDays: v})
	}
	if max > 0 {
		for i := range rep.Steps {
			if rep.Steps[i].AverageDays == max {
				rep.Steps[i].Longest = true
				if rep.LongestStatus == nil {
					st := rep.Steps[i].Status
					rep.LongestStatus = &st
				}
			}
		}
	}
	return rep
}

func (a *apiServer) turnaroundReport(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, a.store.TurnaroundReport())
}
