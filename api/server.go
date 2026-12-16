package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
)

const (
	defaultPageSize = 20
	maxPageSize     = 100
	maxBodyBytes    = 1 << 20
)

var bikeTypes = []string{"city", "road", "mountain", "cargo", "electric"}

var bikeSorts = []string{"brand", "customer", "-brand", "-customer"}

type apiServer struct{ store *Store }

func newRouter(store *Store) *http.ServeMux {
	a := &apiServer{store: store}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", handleHealth)
	mux.HandleFunc("GET /api/customers", a.listCustomers)
	mux.HandleFunc("POST /api/customers", a.createCustomer)
	mux.HandleFunc("GET /api/customers/{id}", a.getCustomer)
	mux.HandleFunc("PUT /api/customers/{id}", a.updateCustomer)
	mux.HandleFunc("DELETE /api/customers/{id}", a.deleteCustomer)
	mux.HandleFunc("GET /api/bikes", a.listBikes)
	mux.HandleFunc("POST /api/bikes", a.createBike)
	mux.HandleFunc("GET /api/bikes/{id}", a.getBike)
	mux.HandleFunc("PUT /api/bikes/{id}", a.updateBike)
	mux.HandleFunc("DELETE /api/bikes/{id}", a.deleteBike)
	registerPartRoutes(mux, store)
	mux.HandleFunc("GET /api/repairs", a.listRepairs)
	mux.HandleFunc("POST /api/repairs", a.createRepair)
	mux.HandleFunc("GET /api/repairs/{id}", a.getRepair)
	mux.HandleFunc("PATCH /api/repairs/{id}/status", a.updateRepairStatus)
	mux.HandleFunc("GET /api/mechanics", a.listMechanics)
	mux.HandleFunc("GET /api/search", a.search)
	mux.HandleFunc("GET /api/reports/turnaround", a.turnaroundReport)
	registerRepairPartRoutes(mux, a)
	registerPlanningRoutes(mux, a)
	registerQuoteRoutes(mux, a)
	return mux
}

func handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

type apiError struct {
	Error string `json:"error"`
	Field string `json:"field,omitempty"`
}

func writeError(w http.ResponseWriter, status int, field, msg string) {
	writeJSON(w, status, apiError{Error: msg, Field: field})
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "body", "request body must be valid JSON")
		return false
	}
	return true
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// customerInput validates and normalises a customer payload.
func customerInput(w http.ResponseWriter, r *http.Request) (Customer, bool) {
	var c Customer
	if !decodeBody(w, r, &c) {
		return c, false
	}
	c = Customer{Name: strings.TrimSpace(c.Name), Phone: strings.TrimSpace(c.Phone), Email: strings.TrimSpace(c.Email)}
	switch {
	case c.Name == "":
		writeError(w, http.StatusBadRequest, "name", "name is required")
	case c.Phone == "":
		writeError(w, http.StatusBadRequest, "phone", "phone is required")
	case c.Email != "" && !validEmail(c.Email):
		writeError(w, http.StatusBadRequest, "email", "email is not a valid address")
	default:
		return c, true
	}
	return c, false
}

func validEmail(e string) bool {
	a, err := mail.ParseAddress(e)
	if err != nil || a.Address != e {
		return false
	}
	at := strings.LastIndex(e, "@")
	domain := e[at+1:]
	return at > 0 && strings.Contains(domain, ".") && !strings.HasPrefix(domain, ".") && !strings.HasSuffix(domain, ".")
}

func bikeInput(w http.ResponseWriter, r *http.Request) (Bike, bool) {
	var b Bike
	if !decodeBody(w, r, &b) {
		return b, false
	}
	b = Bike{
		CustomerID:  strings.TrimSpace(b.CustomerID),
		Brand:       strings.TrimSpace(b.Brand),
		Model:       strings.TrimSpace(b.Model),
		FrameNumber: strings.TrimSpace(b.FrameNumber),
		Type:        b.Type,
	}
	switch {
	case b.CustomerID == "":
		writeError(w, http.StatusBadRequest, "customerId", "customerId is required")
	case b.Brand == "":
		writeError(w, http.StatusBadRequest, "brand", "brand is required")
	case b.Model == "":
		writeError(w, http.StatusBadRequest, "model", "model is required")
	case b.FrameNumber == "":
		writeError(w, http.StatusBadRequest, "frameNumber", "frameNumber is required")
	case !contains(bikeTypes, b.Type):
		writeError(w, http.StatusBadRequest, "type", "type must be one of "+strings.Join(bikeTypes, ", "))
	default:
		return b, true
	}
	return b, false
}

func writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrUnknownBike):
		writeError(w, http.StatusNotFound, "bikeId", "bike not found")
	case errors.Is(err, ErrUnknownMechanic):
		writeError(w, http.StatusNotFound, "mechanicId", "mechanic not found")
	case errors.Is(err, ErrUnknownCustomer):
		writeError(w, http.StatusNotFound, "customerId", "customer not found")
	case errors.Is(err, ErrFrameInUse):
		writeError(w, http.StatusConflict, "frameNumber", "frameNumber is already in use")
	case errors.Is(err, ErrHasBikes):
		writeError(w, http.StatusConflict, "id", "customer still has bikes")
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "id", "not found")
	default:
		writeError(w, http.StatusInternalServerError, "", "internal error")
	}
}

func (a *apiServer) listCustomers(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, a.store.ListCustomers())
}

func (a *apiServer) createCustomer(w http.ResponseWriter, r *http.Request) {
	c, ok := customerInput(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusCreated, a.store.CreateCustomer(c))
}

func (a *apiServer) getCustomer(w http.ResponseWriter, r *http.Request) {
	c, err := a.store.GetCustomer(r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (a *apiServer) updateCustomer(w http.ResponseWriter, r *http.Request) {
	c, ok := customerInput(w, r)
	if !ok {
		return
	}
	c, err := a.store.UpdateCustomer(r.PathValue("id"), c)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (a *apiServer) deleteCustomer(w http.ResponseWriter, r *http.Request) {
	if err := a.store.DeleteCustomer(r.PathValue("id")); err != nil {
		writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *apiServer) createBike(w http.ResponseWriter, r *http.Request) {
	b, ok := bikeInput(w, r)
	if !ok {
		return
	}
	b, err := a.store.CreateBike(b)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, b)
}

func (a *apiServer) getBike(w http.ResponseWriter, r *http.Request) {
	b, err := a.store.GetBike(r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

func (a *apiServer) updateBike(w http.ResponseWriter, r *http.Request) {
	b, ok := bikeInput(w, r)
	if !ok {
		return
	}
	b, err := a.store.UpdateBike(r.PathValue("id"), b)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, b)
}

func (a *apiServer) deleteBike(w http.ResponseWriter, r *http.Request) {
	if err := a.store.DeleteBike(r.PathValue("id")); err != nil {
		writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func intParam(w http.ResponseWriter, v, name string, def, min, max int) (int, bool) {
	if v == "" {
		return def, true
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < min || n > max {
		writeError(w, http.StatusBadRequest, name, name+" must be an integer between "+strconv.Itoa(min)+" and "+strconv.Itoa(max))
		return 0, false
	}
	return n, true
}

func (a *apiServer) listBikes(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query()
	q := BikeQuery{Q: p.Get("q"), CustomerID: p.Get("customerId"), Type: p.Get("type"), Sort: p.Get("sort")}
	if q.Type != "" && !contains(bikeTypes, q.Type) {
		writeError(w, http.StatusBadRequest, "type", "type must be one of "+strings.Join(bikeTypes, ", "))
		return
	}
	if q.Sort != "" && !contains(bikeSorts, q.Sort) {
		writeError(w, http.StatusBadRequest, "sort", "sort must be one of "+strings.Join(bikeSorts, ", "))
		return
	}
	var ok bool
	if q.Page, ok = intParam(w, p.Get("page"), "page", 1, 1, 1000000); !ok {
		return
	}
	if q.PageSize, ok = intParam(w, p.Get("pageSize"), "pageSize", defaultPageSize, 1, maxPageSize); !ok {
		return
	}
	writeJSON(w, http.StatusOK, a.store.ListBikes(q))
}

type transitionBody struct {
	Error   string   `json:"error"`
	Field   string   `json:"field"`
	Allowed []string `json:"allowed"`
}

func (a *apiServer) createRepair(w http.ResponseWriter, r *http.Request) {
	var in Repair
	if !decodeBody(w, r, &in) {
		return
	}
	in = Repair{BikeID: strings.TrimSpace(in.BikeID), Description: strings.TrimSpace(in.Description), MechanicID: strings.TrimSpace(in.MechanicID), Urgent: in.Urgent}
	switch {
	case in.BikeID == "":
		writeError(w, http.StatusBadRequest, "bikeId", "bikeId is required")
		return
	case in.Description == "":
		writeError(w, http.StatusBadRequest, "description", "description is required")
		return
	}
	rep, err := a.store.CreateRepair(in)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusCreated, rep)
}

func (a *apiServer) getRepair(w http.ResponseWriter, r *http.Request) {
	rep, err := a.store.GetRepair(r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) updateRepairStatus(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Status string `json:"status"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	if strings.TrimSpace(in.Status) == "" {
		writeError(w, http.StatusBadRequest, "status", "status is required")
		return
	}
	rep, err := a.store.UpdateRepairStatus(r.PathValue("id"), in.Status, r.Header.Get("If-Match"))
	var se *StaleError
	if errors.As(err, &se) {
		w.Header().Set("ETag", se.Current.ETag())
		writeJSON(w, http.StatusPreconditionFailed, se.Current)
		return
	}
	if errors.Is(err, ErrPreconditionRequired) {
		writeError(w, http.StatusPreconditionRequired, "If-Match", "If-Match header is required")
		return
	}
	var te *TransitionError
	if errors.As(err, &te) {
		writeJSON(w, http.StatusConflict, transitionBody{Error: te.Error(), Field: "status", Allowed: te.Allowed})
		return
	}
	var ae *ApprovalRequiredError
	if errors.As(err, &ae) {
		writeError(w, http.StatusConflict, "status", ae.Error())
		return
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("ETag", rep.ETag())
	writeJSON(w, http.StatusOK, rep)
}

func (a *apiServer) listRepairs(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query()
	q := RepairQuery{Statuses: p["status"], MechanicID: p.Get("mechanicId"), BikeID: p.Get("bikeId")}
	for _, st := range q.Statuses {
		if !contains(repairStatuses, st) {
			writeError(w, http.StatusBadRequest, "status", "status must be one of "+strings.Join(repairStatuses, ", "))
			return
		}
	}
	writeJSON(w, http.StatusOK, a.store.ListRepairs(q))
}

func (a *apiServer) listMechanics(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, a.store.ListMechanics())
}
