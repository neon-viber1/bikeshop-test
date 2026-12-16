package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// withIfMatch sets If-Match to the repair's current ETag on parts and labour changes,
// so tests that are not about the precondition keep their meaning. The precondition
// itself is tested with explicit headers (see repairs_test.go).
func withIfMatch(h http.Handler, req *http.Request) {
	if req.Method == http.MethodGet || req.Header.Get("If-Match") != "" {
		return
	}
	p := strings.Split(strings.Trim(req.URL.Path, "/"), "/")
	if len(p) < 4 || p[0] != "api" || p[1] != "repairs" || (p[3] != "parts" && p[3] != "labour") {
		return
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/repairs/"+p[2], nil))
	req.Header.Set("If-Match", rec.Header().Get("ETag"))
}

func do(t *testing.T, h http.Handler, method, path, body string) (int, []byte) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	withIfMatch(h, req)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

func decode[T any](t *testing.T, b []byte) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatalf("decode %q: %v", b, err)
	}
	return v
}

func mkCustomer(t *testing.T, h http.Handler, name string) Customer {
	t.Helper()
	code, b := do(t, h, "POST", "/api/customers", fmt.Sprintf(`{"name":%q,"phone":"123"}`, name))
	if code != 201 {
		t.Fatalf("create customer: %d %s", code, b)
	}
	return decode[Customer](t, b)
}

func mkBike(t *testing.T, h http.Handler, cid, brand, model, frame, typ string) Bike {
	t.Helper()
	code, b := do(t, h, "POST", "/api/bikes", fmt.Sprintf(`{"customerId":%q,"brand":%q,"model":%q,"frameNumber":%q,"type":%q}`, cid, brand, model, frame, typ))
	if code != 201 {
		t.Fatalf("create bike: %d %s", code, b)
	}
	return decode[Bike](t, b)
}

func wantErr(t *testing.T, code int, b []byte, wantCode int, field string) {
	t.Helper()
	if code != wantCode {
		t.Fatalf("status = %d (%s), want %d", code, b, wantCode)
	}
	e := decode[apiError](t, b)
	if e.Field != field || e.Error == "" {
		t.Fatalf("error = %+v, want field %q", e, field)
	}
}

func TestCustomerCreateValidation(t *testing.T) {
	h := newRouter(NewStore())
	code, b := do(t, h, "POST", "/api/customers", `{"name":"Ann","phone":"1"}`)
	if code != 201 {
		t.Fatalf("status %d", code)
	}
	c := decode[Customer](t, b)
	if c.ID == "" || c.Name != "Ann" || c.Phone != "1" || c.Email != "" {
		t.Fatalf("customer = %+v", c)
	}
	code, b = do(t, h, "POST", "/api/customers", `{"name":"Ann","phone":"1","email":"a@b.co"}`)
	if code != 201 {
		t.Fatalf("status %d %s", code, b)
	}
	cases := []struct{ body, field string }{
		{`{"phone":"1"}`, "name"},
		{`{"name":"  ","phone":"1"}`, "name"},
		{`{"name":"A"}`, "phone"},
		{`{"name":"A","phone":"1","email":"not-an-email"}`, "email"},
		{`{"name":"A","phone":"1","email":"a@b"}`, "email"},
		{`{"name":"A","phone":"1","email":"Bob <a@b.co>"}`, "email"},
		{`not json`, "body"},
	}
	for _, c := range cases {
		code, b := do(t, h, "POST", "/api/customers", c.body)
		wantErr(t, code, b, 400, c.field)
	}
}

func TestCustomerUpdateDelete(t *testing.T) {
	h := newRouter(NewStore())
	c := mkCustomer(t, h, "Ann")
	code, b := do(t, h, "PUT", "/api/customers/"+c.ID, `{"name":"Anna","phone":"2","email":"x@y.io"}`)
	if code != 200 || decode[Customer](t, b).Name != "Anna" {
		t.Fatalf("put: %d %s", code, b)
	}
	code, b = do(t, h, "PUT", "/api/customers/"+c.ID, `{"name":"","phone":"2"}`)
	wantErr(t, code, b, 400, "name")
	code, b = do(t, h, "PUT", "/api/customers/nope", `{"name":"A","phone":"2"}`)
	wantErr(t, code, b, 404, "id")
	code, b = do(t, h, "DELETE", "/api/customers/nope", "")
	wantErr(t, code, b, 404, "id")
	if code, _ = do(t, h, "DELETE", "/api/customers/"+c.ID, ""); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code, _ = do(t, h, "GET", "/api/customers/"+c.ID, ""); code != 404 {
		t.Fatalf("get after delete: %d", code)
	}
}

func TestBikeCreateRules(t *testing.T) {
	h := newRouter(NewStore())
	c := mkCustomer(t, h, "Ann")
	b := mkBike(t, h, c.ID, "Trek", "X", "F1", "road")
	if b.ID == "" || b.CustomerID != c.ID {
		t.Fatalf("bike = %+v", b)
	}
	for _, typ := range bikeTypes {
		mkBike(t, h, c.ID, "B", "M", "T-"+typ, typ)
	}
	code, body := do(t, h, "POST", "/api/bikes", fmt.Sprintf(`{"customerId":%q,"brand":"a","model":"b","frameNumber":"Z","type":"tandem"}`, c.ID))
	wantErr(t, code, body, 400, "type")
	for field, js := range map[string]string{
		"customerId":  `{"brand":"a","model":"b","frameNumber":"Z","type":"city"}`,
		"brand":       fmt.Sprintf(`{"customerId":%q,"model":"b","frameNumber":"Z","type":"city"}`, c.ID),
		"model":       fmt.Sprintf(`{"customerId":%q,"brand":"a","frameNumber":"Z","type":"city"}`, c.ID),
		"frameNumber": fmt.Sprintf(`{"customerId":%q,"brand":"a","model":"b","type":"city"}`, c.ID),
	} {
		code, body = do(t, h, "POST", "/api/bikes", js)
		wantErr(t, code, body, 400, field)
	}
	code, body = do(t, h, "POST", "/api/bikes", `{"customerId":"zzz","brand":"a","model":"b","frameNumber":"Z","type":"city"}`)
	wantErr(t, code, body, 404, "customerId")
	code, body = do(t, h, "POST", "/api/bikes", fmt.Sprintf(`{"customerId":%q,"brand":"a","model":"b","frameNumber":" f1 ","type":"city"}`, c.ID))
	wantErr(t, code, body, 409, "frameNumber")
}

func TestBikeGetUpdateDelete(t *testing.T) {
	h := newRouter(NewStore())
	c1, c2 := mkCustomer(t, h, "Ann"), mkCustomer(t, h, "Ben")
	b1 := mkBike(t, h, c1.ID, "Trek", "X", "F1", "road")
	b2 := mkBike(t, h, c1.ID, "Giant", "Y", "F2", "city")
	code, body := do(t, h, "GET", "/api/bikes/"+b1.ID, "")
	if code != 200 {
		t.Fatalf("get %d", code)
	}
	got := decode[BikeWithCustomer](t, body)
	if got.Customer.ID != c1.ID || got.Customer.Name != "Ann" || got.FrameNumber != "F1" {
		t.Fatalf("got %+v", got)
	}
	code, body = do(t, h, "GET", "/api/bikes/nope", "")
	wantErr(t, code, body, 404, "id")

	put := func(id, cid, frame string) (int, []byte) {
		return do(t, h, "PUT", "/api/bikes/"+id, fmt.Sprintf(`{"customerId":%q,"brand":"N","model":"M","frameNumber":%q,"type":"cargo"}`, cid, frame))
	}
	code, body = put(b1.ID, c2.ID, "F1") // same frame, own bike: allowed; moves owner
	if code != 200 || decode[Bike](t, body).CustomerID != c2.ID {
		t.Fatalf("put own frame: %d %s", code, body)
	}
	code, body = put(b1.ID, c2.ID, "f2")
	wantErr(t, code, body, 409, "frameNumber")
	code, body = put(b1.ID, "zzz", "F1")
	wantErr(t, code, body, 404, "customerId")
	code, body = put("nope", c1.ID, "F9")
	wantErr(t, code, body, 404, "id")
	if code, body = put(b1.ID, c2.ID, "F3"); code != 200 { // frees F1
		t.Fatalf("put: %d %s", code, body)
	}
	mkBike(t, h, c1.ID, "Q", "Q", "F1", "city") // F1 was released

	// customer delete blocked while bikes exist
	code, body = do(t, h, "DELETE", "/api/customers/"+c1.ID, "")
	wantErr(t, code, body, 409, "id")
	code, body = do(t, h, "DELETE", "/api/bikes/nope", "")
	wantErr(t, code, body, 404, "id")
	if code, _ = do(t, h, "DELETE", "/api/bikes/"+b2.ID, ""); code != 204 {
		t.Fatalf("delete bike %d", code)
	}
	mkBike(t, h, c1.ID, "R", "R", "F2", "city") // F2 released by delete
	ids := []string{}
	for _, b := range decode[BikePage](t, func() []byte { _, b := do(t, h, "GET", "/api/bikes?q=ann", ""); return b }()).Items {
		ids = append(ids, b.ID)
	}
	for _, id := range ids {
		do(t, h, "DELETE", "/api/bikes/"+id, "")
	}
	if code, body = do(t, h, "DELETE", "/api/customers/"+c1.ID, ""); code != 204 {
		t.Fatalf("delete customer after bikes: %d %s", code, body)
	}
}

func list(t *testing.T, h http.Handler, query string) BikePage {
	t.Helper()
	code, b := do(t, h, "GET", "/api/bikes"+query, "")
	if code != 200 {
		t.Fatalf("list %s: %d %s", query, code, b)
	}
	return decode[BikePage](t, b)
}

func brands(p BikePage) string {
	var s []string
	for _, b := range p.Items {
		s = append(s, b.Brand)
	}
	return strings.Join(s, ",")
}

func TestListBikes(t *testing.T) {
	h := newRouter(NewStore())
	zed := mkCustomer(t, h, "Zed Zimmer")
	amy := mkCustomer(t, h, "Amy Adams")
	mkBike(t, h, zed.ID, "Bravo", "Alpha", "SN-100", "road")
	mkBike(t, h, amy.ID, "Charlie", "Delta", "SN-200", "city")
	mkBike(t, h, zed.ID, "alpha", "Echo", "XY-300", "road")

	if p := list(t, h, ""); p.Total != 3 || p.Page != 1 || p.PageSize != 20 || len(p.Items) != 3 {
		t.Fatalf("default = %+v", p)
	}
	if p := list(t, h, "?q=nomatch"); p.Items == nil || len(p.Items) != 0 || p.Total != 0 {
		t.Fatalf("empty = %+v", p)
	}
	for q, want := range map[string]int{"BRAVO": 1, "deLTa": 1, "sn-": 2, "xy-300": 1, "ZIMMER": 2, "amy a": 1, "alpha": 2} {
		if p := list(t, h, "?q="+strings.ReplaceAll(q, " ", "%20")); p.Total != want {
			t.Errorf("q=%s total=%d want %d", q, p.Total, want)
		}
	}
	if p := list(t, h, "?type=road"); p.Total != 2 {
		t.Fatalf("type: %+v", p)
	}
	if p := list(t, h, "?type=road&q=bravo"); p.Total != 1 {
		t.Fatalf("type+q: %+v", p)
	}
	for sort, want := range map[string]string{
		"brand": "alpha,Bravo,Charlie", "-brand": "Charlie,Bravo,alpha",
		"customer": "Charlie,Bravo,alpha", "-customer": "Bravo,alpha,Charlie",
	} {
		if got := brands(list(t, h, "?sort="+sort)); got != want {
			t.Errorf("sort=%s got %s want %s", sort, got, want)
		}
	}
	// paging
	p := list(t, h, "?pageSize=2&page=1")
	if len(p.Items) != 2 || p.Total != 3 {
		t.Fatalf("p1 %+v", p)
	}
	p = list(t, h, "?pageSize=2&page=2")
	if len(p.Items) != 1 || p.Total != 3 || p.Page != 2 || p.PageSize != 2 {
		t.Fatalf("p2 %+v", p)
	}
	p = list(t, h, "?pageSize=2&page=9")
	if p.Items == nil || len(p.Items) != 0 || p.Total != 3 {
		t.Fatalf("beyond %+v", p)
	}
	if p = list(t, h, "?pageSize=100"); p.PageSize != 100 {
		t.Fatalf("pageSize 100: %+v", p)
	}
	for q, field := range map[string]string{
		"?sort=model": "sort", "?sort=brand,customer": "sort", "?type=tandem": "type",
		"?page=0": "page", "?page=x": "page", "?pageSize=0": "pageSize", "?pageSize=101": "pageSize", "?pageSize=abc": "pageSize",
	} {
		code, b := do(t, h, "GET", "/api/bikes"+q, "")
		wantErr(t, code, b, 400, field)
	}
}

func TestSeed(t *testing.T) {
	s := NewStore()
	if s.CustomerCount() != 0 || s.BikeCount() != 0 {
		t.Fatal("new store not empty")
	}
	SeedStore(s)
	h := newRouter(s)
	if s.CustomerCount() != 12 || s.BikeCount() != 25 {
		t.Fatalf("seed = %d customers, %d bikes", s.CustomerCount(), s.BikeCount())
	}
	all := list(t, h, "?pageSize=100")
	if all.Total != 25 || len(all.Items) != 25 {
		t.Fatalf("all = %d", all.Total)
	}
	if p := list(t, h, ""); len(p.Items) != 20 || p.Total != 25 {
		t.Fatalf("default page = %d/%d", len(p.Items), p.Total)
	}
	if p := list(t, h, "?page=2"); len(p.Items) != 5 {
		t.Fatalf("page 2 = %d", len(p.Items))
	}
	frames, types := map[string]bool{}, map[string]bool{}
	for _, b := range all.Items {
		frames[b.FrameNumber] = true
		types[b.Type] = true
	}
	if len(frames) != 25 || len(types) != 5 {
		t.Fatalf("frames=%d types=%d", len(frames), len(types))
	}
}

func TestCreateBikesParallel(t *testing.T) {
	s := NewStore()
	h := newRouter(s)
	c := mkCustomer(t, h, "Ann")
	const n = 50
	var wg sync.WaitGroup
	ids := make(chan string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			code, b := do(t, h, "POST", "/api/bikes", fmt.Sprintf(`{"customerId":%q,"brand":"B","model":"M","frameNumber":"P-%d","type":"city"}`, c.ID, i))
			if code != 201 {
				t.Errorf("create %d: %d %s", i, code, b)
				return
			}
			ids <- decode[Bike](t, b).ID
		}(i)
		wg.Add(1)
		go func() { // concurrent readers
			defer wg.Done()
			do(t, h, "GET", "/api/bikes?q=b&sort=-customer", "")
		}()
	}
	wg.Wait()
	close(ids)
	seen := map[string]bool{}
	for id := range ids {
		if seen[id] {
			t.Fatalf("duplicate id %s", id)
		}
		seen[id] = true
	}
	if len(seen) != n || s.BikeCount() != n {
		t.Fatalf("created %d, store has %d", len(seen), s.BikeCount())
	}
}

func TestCreateBikesSameFrameParallel(t *testing.T) {
	h := newRouter(NewStore())
	c := mkCustomer(t, h, "Ann")
	var wg sync.WaitGroup
	var mu sync.Mutex
	codes := map[int]int{}
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			code, _ := do(t, h, "POST", "/api/bikes", fmt.Sprintf(`{"customerId":%q,"brand":"B","model":"M","frameNumber":"SAME","type":"city"}`, c.ID))
			mu.Lock()
			codes[code]++
			mu.Unlock()
		}()
	}
	wg.Wait()
	if codes[201] != 1 || codes[409] != 19 {
		t.Fatalf("codes = %v", codes)
	}
}

func TestListBikesByCustomerID(t *testing.T) {
	h := newRouter(NewStore())
	a := mkCustomer(t, h, "Anna Kowalski")
	b := mkCustomer(t, h, "Anna Kowalski-Jones")
	mkBike(t, h, a.ID, "Gazelle", "A1", "ID-1", "city")
	mkBike(t, h, b.ID, "Trek", "B1", "ID-2", "road")
	mkBike(t, h, b.ID, "Trek", "B2", "ID-3", "road")
	if p := list(t, h, "?q=anna%20kowalski"); p.Total != 3 {
		t.Fatalf("name substring should match both owners: %+v", p)
	}
	if p := list(t, h, "?q=anna%20kowalski&customerId="+a.ID); p.Total != 1 || p.Items[0].FrameNumber != "ID-1" {
		t.Fatalf("customerId a: %+v", p)
	}
	if p := list(t, h, "?customerId="+b.ID); p.Total != 2 {
		t.Fatalf("customerId b: %+v", p)
	}
	if p := list(t, h, "?customerId=nope"); p.Total != 0 || p.Items == nil {
		t.Fatalf("unknown customerId: %+v", p)
	}
}
