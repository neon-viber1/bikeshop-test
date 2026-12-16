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

The dev server starts with 12 customers, 25 bikes, 3 mechanics, 10 repairs and 30 parts; tests start with an empty store.

## Parts API

A part is `{id, sku, name, priceCents, stock, minimumStock}`. Money is whole
integer cents. The API starts with 30 seeded parts, five of them low on stock.

- `GET /api/parts?q=&lowStock=true` – search by sku or name; `lowStock` returns parts with stock at or below their minimum
- `POST /api/parts`, `GET|PUT|DELETE /api/parts/{id}` – CRUD; a duplicate `sku` returns 409
- `POST /api/parts/{id}/stock` with `{delta, reason}` – returns the updated part; a change that would make the stock negative returns 409 and changes nothing
- `GET /api/parts/{id}/stock-history` – `{delta, reason, at, stockAfter}`, newest first

## Parts page

`/parts` lists the parts (SKU, Name, Price, Stock, Minimum). A part is low on
stock when `stock <= minimumStock`; low rows show the text "Low stock" with a
warning symbol, and "Low stock only" filters on them. "Adjust stock" opens a
dialog (amount, positive or negative, and a required reason) that stays open
and shows the API's error when the change is refused. The Parts link in the
navigation shows a badge with the number of low parts.

### Parts CSV import and export

"Import CSV" reads a supplier file with the columns `sku`, `name`, `price`,
`stock` and `minimum` (header case-insensitive, any order). Comma and semicolon
separators work, prices may be `12.50` or `12,50`, quoted fields may contain
separators, quotes and line breaks, and a UTF-8 byte order mark is ignored. Files
over 1 MB or without a required column are refused. A preview shows each row as
New, Changed (old → new), Unchanged or Invalid (line number and reason); nothing
is saved until "Import" is clicked, which saves new and changed rows, skips
invalid ones and shows the added, changed and skipped counts. "Export CSV" writes
`parts.csv`; text cells starting with `=`, `+`, `-`, `@` (or tab/CR) get a leading
`'` so a spreadsheet does not run them as a formula. Values are always shown as
plain text. Example files for the tests live in `e2e/fixtures`.

## Customers page

`/customers` lists bikes with their customer, 20 per page, with Previous/Next
paging, sorting by Customer or Brand, a search box and a type filter. The list
state is kept in the URL query (`q`, `type`, `sort`, `page`), so reloads, shared
links and the browser's Back/Forward buttons show the same list.

## Workshop board

`/workshop` shows the open repairs (everything except collected and cancelled) in the columns Received, Diagnosed, Waiting for parts, In repair and Ready, each with a count. It relies on the repairs, bikes, customers and mechanics API endpoints and only offers the moves the status flow allows. A card can be dragged to an allowed column, or moved with the keyboard: Tab to a card, then to its "Move to ..." button and press Enter or Space. Moves are applied at once and reverted with an error message when the API refuses or fails; results are announced in a polite live region. The Mechanic filter (All, Unassigned, each mechanic) narrows the board.

## Repair order page

`/repairs/:id` shows one repair: number, problem, status, bike, owner, mechanic, the status history and only the next statuses the API allows (buttons). Each card on the Workshop board links to its repair page.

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
