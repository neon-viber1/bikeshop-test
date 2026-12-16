# bikeshop-test
Bicycle repair workshop: customers, repairs and parts (test project)

## Layout

- `api/` – Go API (standard library `net/http`, in-memory store), port 3001
- `web/` – Vue 3 + TypeScript + Vite + Vue Router, port 5173 (proxies `/api` to the API)
- `e2e/` – Playwright end-to-end tests

## Prerequisites

- Go 1.24 or newer (the latest stable release is used in CI)
- Node.js 20 or newer (CI uses 22)

## Install

```
npm install
```

## Run

```
npm run dev
```

Starts the API on http://localhost:3001 and the web app on http://localhost:5173.
Health check: `GET /api/health` returns `{"status":"ok"}`.

## Parts API

A part is `{id, sku, name, priceCents, stock, minimumStock}`. Money is whole
integer cents. The API starts with 30 seeded parts, five of them low on stock.

- `GET /api/parts?q=&lowStock=true` – search by sku or name; `lowStock` returns parts with stock at or below their minimum
- `POST /api/parts`, `GET|PUT|DELETE /api/parts/{id}` – CRUD; a duplicate `sku` returns 409
- `POST /api/parts/{id}/stock` with `{delta, reason}` – returns the updated part; a change that would make the stock negative returns 409 and changes nothing
- `GET /api/parts/{id}/stock-history` – `{delta, reason, at, stockAfter}`, newest first

## Build

```
npm run build
```

Produces `api/bin/api` and `web/dist`.

## Test

```
npm test
```

Runs `go test ./...` in `api` and vitest in `web`.

## End-to-end tests

```
npx playwright install chromium
npm run e2e
```

Playwright starts the API and web app itself. Screenshots are written to
`e2e/screenshots` (or to `$TEST_CASE_SCREENSHOT_DIR` when set) and the HTML
report to `playwright-report`.
