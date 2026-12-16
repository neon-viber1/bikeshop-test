package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
)

func pdo(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var rd *bytes.Reader
	if body != "" {
		rd = bytes.NewReader([]byte(body))
	} else {
		rd = bytes.NewReader(nil)
	}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, rd)
	withIfMatch(h, req)
	h.ServeHTTP(rec, req)
	return rec
}

func pdecode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func TestPartsSeed(t *testing.T) {
	h := newRouter(seeded())
	all := pdecode[[]Part](t, pdo(t, h, "GET", "/api/parts", ""))
	if len(all) != 30 {
		t.Fatalf("parts = %d", len(all))
	}
	skus := map[string]bool{}
	for _, p := range all {
		skus[p.SKU] = true
	}
	if len(skus) != 30 {
		t.Fatalf("unique skus = %d", len(skus))
	}
	low := pdecode[[]Part](t, pdo(t, h, "GET", "/api/parts?lowStock=true", ""))
	if len(low) != 5 {
		t.Fatalf("low = %d", len(low))
	}
}

func TestPartJSONShape(t *testing.T) {
	h := newRouter(NewStore())
	rec := pdo(t, h, "POST", "/api/parts", `{"sku":"A-1","name":"Bell","priceCents":1250,"stock":2,"minimumStock":1}`)
	if rec.Code != 201 {
		t.Fatalf("status %d", rec.Code)
	}
	m := pdecode[map[string]any](t, rec)
	if len(m) != 6 {
		t.Fatalf("keys = %v", m)
	}
	for _, k := range []string{"id", "sku", "name", "priceCents", "stock", "minimumStock"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("missing %s", k)
		}
	}
	if rec.Body.String() == "" || bytes.Contains(rec.Body.Bytes(), []byte("1250.")) {
		t.Fatalf("money not integer: %s", rec.Body.String())
	}
}

func TestCRUDAndSKU(t *testing.T) {
	h := newRouter(NewStore())
	a := pdecode[Part](t, pdo(t, h, "POST", "/api/parts", `{"id":"x","sku":"A-1","name":"Bell","priceCents":100,"stock":1,"minimumStock":1}`))
	if a.ID == "x" || a.ID == "" {
		t.Fatalf("id = %q", a.ID)
	}
	b := pdecode[Part](t, pdo(t, h, "POST", "/api/parts", `{"sku":"B-1","name":"Horn","priceCents":200,"stock":5,"minimumStock":1}`))
	if c := pdo(t, h, "POST", "/api/parts", `{"sku":"a-1","name":"Dup","priceCents":1}`).Code; c != 409 {
		t.Fatalf("dup create = %d", c)
	}
	if c := pdo(t, h, "PUT", "/api/parts/"+b.ID, `{"sku":"A-1","name":"Horn","priceCents":200,"stock":5,"minimumStock":1}`).Code; c != 409 {
		t.Fatalf("dup update = %d", c)
	}
	if got := pdecode[Part](t, pdo(t, h, "GET", "/api/parts/"+b.ID, "")); got.SKU != "B-1" {
		t.Fatalf("changed after 409: %+v", got)
	}
	rec := pdo(t, h, "PUT", "/api/parts/"+b.ID, `{"sku":"B-1","name":"Big horn","priceCents":250,"stock":7,"minimumStock":2}`)
	if rec.Code != 200 || pdecode[Part](t, rec).Name != "Big horn" {
		t.Fatalf("update: %d %s", rec.Code, rec.Body)
	}
	hist := pdecode[[]StockChange](t, pdo(t, h, "GET", "/api/parts/"+b.ID+"/stock-history", ""))
	if len(hist) != 1 || hist[0].Delta != 2 || hist[0].StockAfter != 7 {
		t.Fatalf("history = %+v", hist)
	}
	if c := pdo(t, h, "DELETE", "/api/parts/"+b.ID, "").Code; c != 204 {
		t.Fatalf("delete = %d", c)
	}
	for _, r := range [][2]string{{"GET", ""}, {"PUT", `{"sku":"Z","name":"Z"}`}, {"DELETE", ""}} {
		if c := pdo(t, h, r[0], "/api/parts/"+b.ID, r[1]).Code; c != 404 {
			t.Fatalf("%s after delete = %d", r[0], c)
		}
	}
	if c := pdo(t, h, "POST", "/api/parts/nope/stock", `{"delta":1,"reason":"x"}`).Code; c != 404 {
		t.Fatalf("stock 404 = %d", c)
	}
	if c := pdo(t, h, "GET", "/api/parts/nope/stock-history", "").Code; c != 404 {
		t.Fatalf("history 404 = %d", c)
	}
}

func TestValidation(t *testing.T) {
	h := newRouter(NewStore())
	for _, body := range []string{
		`{"sku":"A","name":"N","priceCents":12.5}`,
		`{"sku":"A","name":"N","priceCents":-1}`,
		`{"sku":"A","name":"N","priceCents":1,"stock":-1}`,
		`{"sku":"A","name":"N","priceCents":1,"minimumStock":-1}`,
		`{"sku":" ","name":"N","priceCents":1}`,
		`{"sku":"A","name":"","priceCents":1}`,
		`{bad`,
	} {
		if c := pdo(t, h, "POST", "/api/parts", body).Code; c != 400 {
			t.Fatalf("%s = %d", body, c)
		}
	}
}

func TestFilters(t *testing.T) {
	h := newRouter(NewStore())
	pdo(t, h, "POST", "/api/parts", `{"sku":"BRK-9","name":"Brake pad","priceCents":1,"stock":2,"minimumStock":2}`)
	pdo(t, h, "POST", "/api/parts", `{"sku":"CHN-9","name":"Chain","priceCents":1,"stock":3,"minimumStock":2}`)
	if n := len(pdecode[[]Part](t, pdo(t, h, "GET", "/api/parts?q=BRAKE", ""))); n != 1 {
		t.Fatalf("name q = %d", n)
	}
	if n := len(pdecode[[]Part](t, pdo(t, h, "GET", "/api/parts?q=chn", ""))); n != 1 {
		t.Fatalf("sku q = %d", n)
	}
	low := pdecode[[]Part](t, pdo(t, h, "GET", "/api/parts?lowStock=true", ""))
	if len(low) != 1 || low[0].SKU != "BRK-9" {
		t.Fatalf("low = %+v", low)
	}
}

func TestStockAndHistory(t *testing.T) {
	h := newRouter(NewStore())
	p := pdecode[Part](t, pdo(t, h, "POST", "/api/parts", `{"sku":"A","name":"N","priceCents":1,"stock":2}`))
	path := "/api/parts/" + p.ID
	if got := pdecode[[]StockChange](t, pdo(t, h, "GET", path+"/stock-history", "")); got == nil || len(got) != 0 {
		t.Fatalf("empty history = %v", got)
	}
	if got := pdo(t, h, "GET", path+"/stock-history", "").Body.String(); got != "[]\n" {
		t.Fatalf("empty body = %q", got)
	}
	if got := pdecode[Part](t, pdo(t, h, "POST", path+"/stock", `{"delta":3,"reason":"delivery"}`)); got.Stock != 5 {
		t.Fatalf("stock = %d", got.Stock)
	}
	if c := pdo(t, h, "POST", path+"/stock", `{"delta":-6,"reason":"sale"}`).Code; c != 409 {
		t.Fatalf("negative = %d", c)
	}
	if got := pdecode[Part](t, pdo(t, h, "POST", path+"/stock", `{"delta":-5,"reason":"sale"}`)); got.Stock != 0 {
		t.Fatalf("to zero = %d", got.Stock)
	}
	if c := pdo(t, h, "POST", path+"/stock", `{"delta":0,"reason":"x"}`).Code; c != 400 {
		t.Fatalf("zero delta = %d", c)
	}
	if c := pdo(t, h, "POST", path+"/stock", `{"delta":1}`).Code; c != 400 {
		t.Fatalf("no reason = %d", c)
	}
	hist := pdecode[[]StockChange](t, pdo(t, h, "GET", path+"/stock-history", ""))
	if len(hist) != 2 || hist[0].Delta != -5 || hist[0].StockAfter != 0 || hist[1].Delta != 3 || hist[1].StockAfter != 5 || hist[0].Reason != "sale" || hist[0].At.IsZero() {
		t.Fatalf("history = %+v", hist)
	}
}

func TestConcurrentWithdrawLastPiece(t *testing.T) {
	const n = 50
	h := newRouter(NewStore())
	p := pdecode[Part](t, pdo(t, h, "POST", "/api/parts", `{"sku":"A","name":"N","priceCents":1,"stock":1}`))
	codes := make([]int, n)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			codes[i] = pdo(t, h, "POST", "/api/parts/"+p.ID+"/stock", `{"delta":-1,"reason":"sale"}`).Code
		}(i)
	}
	close(start)
	wg.Wait()
	ok, conflict := 0, 0
	for _, c := range codes {
		switch c {
		case 200:
			ok++
		case 409:
			conflict++
		}
	}
	if ok != 1 || conflict != n-1 {
		t.Fatalf("ok=%d conflict=%d", ok, conflict)
	}
	if got := pdecode[Part](t, pdo(t, h, "GET", "/api/parts/"+p.ID, "")); got.Stock != 0 {
		t.Fatalf("stock = %d", got.Stock)
	}
	if hist := pdecode[[]StockChange](t, pdo(t, h, "GET", "/api/parts/"+p.ID+"/stock-history", "")); len(hist) != 1 {
		t.Fatalf("history = %d", len(hist))
	}
}

func TestConcurrentWithdrawLastPieceStore(t *testing.T) {
	s := NewStore()
	p, _ := s.CreatePart(Part{SKU: "A", Name: "N", Stock: 1})
	var wg sync.WaitGroup
	var mu sync.Mutex
	ok := 0
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.AdjustStock(p.ID, -1, "sale"); err == nil {
				mu.Lock()
				ok++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if ok != 1 {
		t.Fatalf("successes = %d", ok)
	}
}

func TestPutWithoutStockKeepsStock(t *testing.T) {
	h := newRouter(NewStore())
	p := pdecode[Part](t, pdo(t, h, "POST", "/api/parts", `{"sku":"A","name":"N","priceCents":100,"stock":7,"minimumStock":1}`))
	rec := pdo(t, h, "PUT", "/api/parts/"+p.ID, `{"sku":"A","name":"Renamed","priceCents":150,"minimumStock":2}`)
	got := pdecode[Part](t, rec)
	if rec.Code != 200 || got.Stock != 7 || got.Name != "Renamed" || got.MinimumStock != 2 {
		t.Fatalf("put: %d %+v", rec.Code, got)
	}
	if hist := pdecode[[]StockChange](t, pdo(t, h, "GET", "/api/parts/"+p.ID+"/stock-history", "")); len(hist) != 0 {
		t.Fatalf("history = %+v", hist)
	}
	// explicit stock 0 still sets stock to 0 and is recorded
	got = pdecode[Part](t, pdo(t, h, "PUT", "/api/parts/"+p.ID, `{"sku":"A","name":"Renamed","priceCents":150,"stock":0}`))
	if got.Stock != 0 {
		t.Fatalf("explicit zero: %+v", got)
	}
	if hist := pdecode[[]StockChange](t, pdo(t, h, "GET", "/api/parts/"+p.ID+"/stock-history", "")); len(hist) != 1 || hist[0].Delta != -7 {
		t.Fatalf("history = %+v", hist)
	}
}

func seeded() *Store { s := NewStore(); seedParts(s); return s }
