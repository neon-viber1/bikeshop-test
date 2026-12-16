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

## API

JSON endpoints under `/api` (errors are `{"error": "...", "field": "..."}`):

- `POST /api/customers` – body `{name, phone, email?}`; 201, or 400 naming the invalid field
- `GET /api/customers`, `GET|PUT|DELETE /api/customers/:id` – DELETE returns 409 while the customer still has bikes
- `POST /api/bikes` – body `{customerId, brand, model, frameNumber, type}`; `type` is one of `city`, `road`, `mountain`, `cargo`, `electric`; 404 for an unknown `customerId`, 409 for a frame number already in use
- `GET /api/bikes?q=&type=&page=&pageSize=&sort=` – returns `{items, total, page, pageSize}`; `q` is a case-insensitive substring match on brand, model, frame number or customer name; `sort` is one of `brand`, `customer`, `-brand`, `-customer`; `pageSize` defaults to 20 (1 to 100, larger values are rejected with 400)
- `GET /api/bikes/:id` (customer embedded), `PUT /api/bikes/:id`, `DELETE /api/bikes/:id`

- `POST /api/repairs` – body `{bikeId, description, mechanicId?}`; 201 with a repair `{id, number, bikeId, description, status, mechanicId, createdAt, updatedAt}` in status `received` (`number` like `R-0001`); 404 for an unknown `bikeId` or `mechanicId`
- `GET /api/repairs?status=&mechanicId=&bikeId=` – newest first; `status` may be repeated (`?status=received&status=ready`) and must be one of `received`, `diagnosed`, `waiting_for_parts`, `in_repair`, `ready`, `collected`, `cancelled`
- `GET /api/repairs/:id` – the repair plus `history`, a list of `{from, to, at}` status changes
- `PATCH /api/repairs/:id/status` – body `{status}`. Allowed: `received` → `diagnosed`; `diagnosed` → `waiting_for_parts` or `in_repair`; `waiting_for_parts` → `in_repair`; `in_repair` → `waiting_for_parts` or `ready`; `ready` → `collected`; any status except `collected` (and `cancelled` itself) → `cancelled`. Anything else returns 409 `{error, field: "status", allowed: [...]}` with the allowed next statuses
- `GET /api/mechanics` – the seeded mechanics `mech-1`, `mech-2`, `mech-3`
- `GET /api/search?q=&limit=` – returns `{customers, bikes, repairs, customersTotal, bikesTotal, repairsTotal}`. `q` is a case-insensitive substring match on customer name, phone or email, bike brand, model, frame number or owner, and repair number, problem, status or bike/owner (a query with at least 3 digits also matches phones ignoring spaces, `+`, `-` and brackets). Each group holds at most `limit` entries (default 8, 1 to 20, otherwise 400 with `field: "limit"`); repairs are newest first and include their `bike` and `customer`. A blank `q` returns empty groups

The dev server starts with 12 customers, 25 bikes, 3 mechanics, 10 repairs and 30 parts; tests start with an empty store.

## Parts API

A part is `{id, sku, name, priceCents, stock, minimumStock}`. Money is whole
integer cents. The API starts with 30 seeded parts, five of them low on stock.

- `GET /api/parts?q=&lowStock=true` – search by sku or name; `lowStock` returns parts with stock at or below their minimum
- `POST /api/parts`, `GET|PUT|DELETE /api/parts/{id}` – CRUD; a duplicate `sku` returns 409
- `POST /api/parts/{id}/stock` with `{delta, reason}` – returns the updated part; a change that would make the stock negative returns 409 and changes nothing
- `GET /api/parts/{id}/stock-history` – `{delta, reason, at, stockAfter}`, newest first

## Customers page

`/customers` lists bikes with their customer, 20 per page, with Previous/Next
paging, sorting by Customer or Brand, a search box and a type filter. The list
state is kept in the URL query (`q`, `type`, `sort`, `page`), so reloads, shared
links and the browser's Back/Forward buttons show the same list.

## Repair order page

`/repairs/:id` shows one repair: number, problem, status, bike, owner, mechanic, the status history and only the next statuses the API allows (buttons). The Workshop page lists every repair with a link to its page.

## Global search

The header of every page has a "Search everything" box. Type at least 2 characters to find repairs, bikes and customers (by name, phone, email, brand, model, frame number, repair number or problem text). Press `/` anywhere to focus it, use ArrowUp/ArrowDown to pick a result, Enter to open it and Escape to clear it. A repair opens `/repairs/:id`; a bike or customer opens `/customers` filtered by its frame number or name.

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
