package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
	"time"
)

const (
	vatPercent = 21
	// approvalThresholdCents is the total including VAT above which a repair needs an approved quote
	// before it can move to in_repair. Exactly this amount needs no quote.
	approvalThresholdCents = 10000
	maxRemarkLen           = 500

	QuotePending  = "pending"
	QuoteApproved = "approved"
	QuoteDeclined = "declined"
)

var (
	// ErrQuoteDecided is returned when a quote that already has a decision is decided again.
	ErrQuoteDecided = errors.New("this quote has already been decided")
	// ErrQuoteOutdated is returned when the repair changed after the quote was made.
	ErrQuoteOutdated = errors.New("this quote is outdated because the repair changed")
	// ErrQuoteClosed is returned when the repair is collected or cancelled.
	ErrQuoteClosed = errors.New("no quote can be made or decided for a collected or cancelled repair")
)

// ApprovalRequiredError is returned when a repair needs an approved, still valid quote to go to in_repair.
type ApprovalRequiredError struct{ TotalInclVAT int64 }

func (e *ApprovalRequiredError) Error() string {
	return "quote approval required for repairs above 100.00 euro incl. VAT"
}

// vatOf is 21% of a subtotal in whole cents, rounded half up.
func vatOf(subtotal int64) int64 { return (subtotal*vatPercent + 50) / 100 }

// Quote is an offer to the customer: a snapshot of the parts and labour of a repair.
type Quote struct {
	ID            string       `json:"id"`
	RepairID      string       `json:"repairId"`
	Code          string       `json:"code"`
	Status        string       `json:"status"`
	Remark        string       `json:"remark"`
	Lines         []RepairPart `json:"lines"`
	LabourMinutes int          `json:"labourMinutes"`
	PartsCents    int64        `json:"partsCents"`
	LabourCents   int64        `json:"labourCents"`
	SubtotalCents int64        `json:"subtotalCents"`
	VATCents      int64        `json:"vatCents"`
	TotalCents    int64        `json:"totalCents"`
	CreatedAt     time.Time    `json:"createdAt"`
	DecidedAt     *time.Time   `json:"decidedAt"`
}

// QuoteInfo is a quote as the workshop sees it.
type QuoteInfo struct {
	Quote
	Path string `json:"path"`
	// Current is true while the repair still has exactly the parts and labour of the quote.
	Current bool `json:"current"`
	// Valid is true for an approved quote that is still current: the only state that counts as approval.
	Valid bool `json:"valid"`
}

// PublicQuoteLine is a line as the customer sees it.
type PublicQuoteLine struct {
	Name           string `json:"name"`
	Quantity       int    `json:"quantity"`
	UnitPriceCents int64  `json:"unitPriceCents"`
	LineTotalCents int64  `json:"lineTotalCents"`
}

// PublicQuote is everything the customer link shows: that quote and nothing else.
type PublicQuote struct {
	Number        string            `json:"number"`
	Description   string            `json:"description"`
	Bike          string            `json:"bike"`
	Lines         []PublicQuoteLine `json:"lines"`
	LabourMinutes int               `json:"labourMinutes"`
	PartsCents    int64             `json:"partsCents"`
	LabourCents   int64             `json:"labourCents"`
	SubtotalCents int64             `json:"subtotalCents"`
	VATCents      int64             `json:"vatCents"`
	TotalCents    int64             `json:"totalCents"`
	Status        string            `json:"status"`
	Remark        string            `json:"remark"`
	Current       bool              `json:"current"`
	Open          bool              `json:"open"`
}

func newQuoteCode() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// quoteCurrent reports whether the repair still has the parts and labour the quote was made for.
// Every change to lines or labour therefore invalidates an approval, and changing it back restores it.
// The caller holds s.mu.
func (s *Store) quoteCurrent(q *Quote) bool {
	lines := s.lines[q.RepairID]
	if len(lines) != len(q.Lines) || s.labour[q.RepairID] != q.LabourMinutes {
		return false
	}
	for i, l := range lines {
		o := q.Lines[i]
		if l.PartID != o.PartID || l.Quantity != o.Quantity || l.UnitPriceCents != o.UnitPriceCents {
			return false
		}
	}
	return true
}

// repairTotalInclVAT is the current total of a repair including VAT. The caller holds s.mu.
func (s *Store) repairTotalInclVAT(id string) int64 {
	var sub int64
	for _, l := range s.lines[id] {
		sub += l.LineTotalCents
	}
	sub += labourCents(s.labour[id])
	return sub + vatOf(sub)
}

func (s *Store) quoteInfo(q *Quote) QuoteInfo {
	cur := s.quoteCurrent(q)
	c := *q
	c.Lines = append([]RepairPart{}, q.Lines...)
	return QuoteInfo{Quote: c, Path: "/quote/" + q.Code, Current: cur, Valid: cur && q.Status == QuoteApproved}
}

// approvedLocked reports whether the repair has an approved quote that is still valid.
func (s *Store) approvedLocked(repairID string) bool {
	q := s.quotes[s.latestQuote[repairID]]
	return q != nil && q.Status == QuoteApproved && s.quoteCurrent(q)
}

// CreateQuote snapshots the parts and labour of a repair. It replaces the repair's earlier quote,
// whose link stops working.
func (s *Store) CreateQuote(repairID string) (QuoteInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	// A quote does not edit the repair data, so it needs no If-Match ("*" matches any
	// version), but it shows in GET /api/repairs/:id, so it bumps the version.
	r, err := s.editableRepair(repairID, "*")
	if errors.Is(err, ErrRepairLocked) {
		return QuoteInfo{}, ErrQuoteClosed
	}
	if err != nil {
		return QuoteInfo{}, err
	}
	var parts int64
	lines := append([]RepairPart{}, s.lines[repairID]...)
	for _, l := range lines {
		parts += l.LineTotalCents
	}
	m := s.labour[repairID]
	lab := labourCents(m)
	sub := parts + lab
	vat := vatOf(sub)
	s.quoteSeq++
	q := &Quote{ID: "q" + itoa(s.quoteSeq), RepairID: r.ID, Code: newQuoteCode(), Status: QuotePending, Lines: lines,
		LabourMinutes: m, PartsCents: parts, LabourCents: lab, SubtotalCents: sub, VATCents: vat, TotalCents: sub + vat,
		CreatedAt: s.now()}
	if old := s.quotes[s.latestQuote[repairID]]; old != nil {
		delete(s.quoteCodes, old.Code)
	}
	s.quotes[q.ID] = q
	s.quoteCodes[q.Code] = q.ID
	s.latestQuote[repairID] = q.ID
	s.bumpVersionLocked(repairID)
	return s.quoteInfo(q), nil
}

// GetRepairQuote returns the latest quote of a repair.
func (s *Store) GetRepairQuote(repairID string) (QuoteInfo, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.repairs[repairID]; !ok {
		return QuoteInfo{}, ErrNotFound
	}
	q := s.quotes[s.latestQuote[repairID]]
	if q == nil {
		return QuoteInfo{}, ErrNotFound
	}
	return s.quoteInfo(q), nil
}

func (s *Store) publicQuote(q *Quote) PublicQuote {
	r := s.repairs[q.RepairID]
	b := s.bikes[r.BikeID]
	lines := make([]PublicQuoteLine, 0, len(q.Lines))
	for _, l := range q.Lines {
		lines = append(lines, PublicQuoteLine{Name: l.Name, Quantity: l.Quantity, UnitPriceCents: l.UnitPriceCents, LineTotalCents: l.LineTotalCents})
	}
	cur := s.quoteCurrent(q)
	open := r.Status != StatusCollected && r.Status != StatusCancelled
	return PublicQuote{Number: r.Number, Description: r.Description, Bike: strings.TrimSpace(b.Brand + " " + b.Model),
		Lines: lines, LabourMinutes: q.LabourMinutes, PartsCents: q.PartsCents, LabourCents: q.LabourCents,
		SubtotalCents: q.SubtotalCents, VATCents: q.VATCents, TotalCents: q.TotalCents, Status: q.Status,
		Remark: q.Remark, Current: cur, Open: open && cur && q.Status == QuotePending}
}

// GetPublicQuote looks a quote up by its secret code.
func (s *Store) GetPublicQuote(code string) (PublicQuote, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	q := s.quotes[s.quoteCodes[code]]
	if q == nil {
		return PublicQuote{}, ErrNotFound
	}
	return s.publicQuote(q), nil
}

// DecideQuote records the customer's decision ("approve" or "decline"). It can be made once.
func (s *Store) DecideQuote(code, decision, remark string) (PublicQuote, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	q := s.quotes[s.quoteCodes[code]]
	if q == nil {
		return PublicQuote{}, ErrNotFound
	}
	if q.Status != QuotePending {
		return PublicQuote{}, ErrQuoteDecided
	}
	if st := s.repairs[q.RepairID].Status; st == StatusCollected || st == StatusCancelled {
		return PublicQuote{}, ErrQuoteClosed
	}
	if !s.quoteCurrent(q) {
		return PublicQuote{}, ErrQuoteOutdated
	}
	if decision == "approve" {
		q.Status = QuoteApproved
	} else {
		q.Status = QuoteDeclined
	}
	q.Remark = remark
	at := s.now()
	q.DecidedAt = &at
	s.bumpVersionLocked(q.RepairID)
	return s.publicQuote(q), nil
}
