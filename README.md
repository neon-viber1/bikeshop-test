# bikeshop-test
Bicycle repair workshop: customers, repairs and parts (test project)

## Layout

- `api/` – Go API (standard library `net/http`, in-memory store), port 3001
- `web/` – Vue 3 + TypeScript + Vite + Vue Router, port 5173 (proxies `/api` to the API); pages include the mechanic's phone view `/my-day`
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
- `GET /api/bikes?q=&customerId=&type=&page=&pageSize=&sort=` – returns `{items, total, page, pageSize}`; `customerId` limits the list to one customer's bikes; `q` is a case-insensitive substring match on brand, model, frame number or customer name; `sort` is one of `brand`, `customer`, `-brand`, `-customer`; `pageSize` defaults to 20 (1 to 100, larger values are rejected with 400)
- `GET /api/bikes/:id` (customer embedded), `PUT /api/bikes/:id`, `DELETE /api/bikes/:id`

- `POST /api/repairs` – body `{bikeId, description, mechanicId?, urgent?}`; 201 with a repair `{id, number, bikeId, description, status, mechanicId, urgent, createdAt, updatedAt}` in status `received` (`number` like `R-0001`); 404 for an unknown `bikeId` or `mechanicId`
- `GET /api/repairs?status=&mechanicId=&bikeId=` – newest first; `status` may be repeated (`?status=received&status=ready`) and must be one of `received`, `diagnosed`, `waiting_for_parts`, `in_repair`, `ready`, `collected`, `cancelled`
- `GET /api/repairs/:id` – the repair plus `history`, a list of `{from, to, at}` status changes. The response has an `ETag` header that changes with every change to the repair (`POST /api/repairs` and a successful PATCH return it too)
- `PATCH /api/repairs/:id/status` – body `{status}` (moving to `in_repair` may need an approved quote, see Quotes). Allowed: `received` → `diagnosed`; `diagnosed` → `waiting_for_parts` or `in_repair`; `waiting_for_parts` → `in_repair`; `in_repair` → `waiting_for_parts` or `ready`; `ready` → `collected`; any status except `collected` (and `cancelled` itself) → `cancelled`. Anything else returns 409 `{error, field: "status", allowed: [...]}` with the allowed next statuses. Every change needs an `If-Match` header with the ETag from the last read (a list of tags or `*` is also accepted; weak tags never match). Without it the API returns 428 `{error, field: "If-Match"}`; with an outdated value it returns 412 with the current repair and its history as body and its current `ETag` header. A refused request (428, 412, 409, 404, 400) changes nothing, including the history. The same `If-Match` rule applies to `POST /api/repairs/:id/parts`, `PATCH|DELETE /api/repairs/:id/parts/:lineId` and `PUT /api/repairs/:id/labour` (their responses carry the new `ETag`); making or deciding a quote also changes the ETag but needs no `If-Match`. The web app and the e2e specs send the ETag of the last read The order of checks is 404, 400, 428, 412, 409
- `GET /api/mechanics` – the seeded mechanics `mech-1`, `mech-2`, `mech-3`
- `GET /api/reports/turnaround` – the turnaround report, see Reports page
- `GET /api/search?q=&limit=` – returns `{customers, bikes, repairs, customersTotal, bikesTotal, repairsTotal}`. `q` is a case-insensitive substring match on customer name, phone or email, bike brand, model, frame number or owner, and repair number, problem, status or bike/owner (a query with at least 3 digits also matches phones ignoring spaces, `+`, `-` and brackets). Each group holds at most `limit` entries (default 8, 1 to 20, otherwise 400 with `field: "limit"`); repairs are newest first and include their `bike` and `customer`. A blank `q` returns empty groups

The web app has a counter check-in page at `/workshop/check-in` (linked from the Workshop page). It registers a repair in one submit for an existing or new customer and an existing or new bike, warns about duplicate customers (same phone or email), frame numbers already in use and bikes that already have an open repair, and uses only the endpoints above.

The dev server starts with 12 customers, 25 bikes, 3 mechanics, 10 repairs and 30 parts; tests start with an empty store.

## Planning

A repair has a yes/no `urgent` (default `false`). It is set at check-in (the "Urgent" checkbox) or in `POST /api/repairs`, and changed on the repair page or with `PATCH /api/repairs/:id/urgent` (body `{urgent}`, same `If-Match` rule as the other changes). The board, the repair page and the planning show it as "Urgent" text with a warning symbol.

Opening days (one shared calendar in `api/calendar.go`, dates are plain `YYYY-MM-DD` in Europe/Amsterdam, public holidays are not taken into account): Monday to Saturday are open, Sunday is always closed, and Saturdays are closed in winter, from 1 November up to and including the last day of February.

- `GET /api/planning?week=YYYY-MM-DD` – the week (Monday to Saturday) that contains the date, default the current week; 400 with `field: "week"` for an invalid date. Returns `{weekStart, days: [{date, weekday, open, closedReason}], mechanics: [{id, name, days: [{date, plannedHours, overBooked, entries: [{repairId, number, hours, urgent}]}]}]}`
- `PUT /api/repairs/:id/plan` – body `{mechanicId, date, hours}` (`hours` from 0.25 to 24 in steps of 0.25); needs `If-Match`; returns the repair, which also has a `plan` `{repairId, mechanicId, date, hours}` (or `null`). Planning sets the repair's `mechanicId` and replaces an earlier plan of the repair. Checks run in the order 404, 400, 428, 412, 409. A refusal returns 409 and changes nothing: a closed day (`field: "date"`, also for an urgent repair), a collected or cancelled repair (`field: "status"`) or, for a non-urgent repair, a day that would go above 8 hours (`field: "hours"`; exactly 8 hours is allowed)
- `DELETE /api/repairs/:id/plan` – removes the plan (the mechanic stays); needs `If-Match`

A mechanic works 8 hours a day. An urgent repair is always accepted on an open day, also when that brings the day above 8 hours; the day is then shown as over-booked with the planned hours and accepts no more non-urgent repairs. Other plans are not moved, and an urgent repair that stops being urgent keeps its plan.

`/planning` (the Planning link in the navigation) opens on the current week with Previous week, Next week and This week (the week is kept in the URL as `?week=`). It shows Monday to Saturday with a row per mechanic, the planned hours of each day (for example "6 / 8 h"), "Over-booked: 10 h planned" and "Closed" for closed days, and a form to plan a repair on a mechanic and a day; the reason of a refusal is shown next to the form.

## Parts API

A part is `{id, sku, name, priceCents, stock, minimumStock}`. Money is whole
integer cents. The API starts with 30 seeded parts, five of them low on stock.

- `GET /api/parts?q=&lowStock=true` – search by sku or name; `lowStock` returns parts with stock at or below their minimum
- `POST /api/parts`, `GET|PUT|DELETE /api/parts/{id}` – CRUD; a duplicate `sku` returns 409
- `POST /api/parts/{id}/stock` with `{delta, reason}` – returns the updated part; a change that would make the stock negative returns 409 and changes nothing
- `GET /api/parts/{id}/stock-history` – `{delta, reason, at, stockAfter}`, newest first

## Parts and labour on a repair

`GET /api/repairs/:id` also returns `parts` (always a list of `{id, partId, sku, name, unitPriceCents, quantity, lineTotalCents}`), `labour` `{minutes, rateCents, totalCents}` and `totals` `{partsCents, labourCents, totalCents}`, all in whole cents.

- `POST /api/repairs/:id/parts` – body `{partId, quantity}`; adding a part that is already on the repair increases its line. The unit price is the part's price at the time the line is created
- `PATCH /api/repairs/:id/parts/:lineId` – body `{quantity}` (1 or more)
- `DELETE /api/repairs/:id/parts/:lineId`
- `PUT /api/repairs/:id/labour` – body `{minutes}`; a multiple of 15 from 0 to 1440, otherwise 400. Labour costs 60 euro per hour, i.e. 1500 cents per 15 minutes

Each of these returns the updated repair. Stock is reserved as soon as a part is added: the stock goes down at once, removing a part or lowering its quantity puts exactly that amount back, and setting the repair to `ready` does not touch the stock. Adding or increasing beyond the available stock returns 409 and changes nothing. Cancelling a repair (from any status that may be cancelled, including `ready`) puts all its parts back exactly once; the lines stay on the repair. Parts and labour of a `collected` or `cancelled` repair cannot be changed (409). Every stock change is in the part's stock history with the repair number (for example `R-0001`) as reason.

## Quotes and customer approval

A repair gets a quote from the repair order page ("Create quote"). The quote is a snapshot of the parts and labour with the subtotal, VAT of 21% (rounded half up to whole cents) and the total including VAT, shown in euros. Making a new quote replaces the earlier one, and the earlier link stops working.

- `POST /api/repairs/:id/quote` – 201 with the quote `{code, path, status, lines, subtotalCents, vatCents, totalCents, current, valid, ...}`; 409 for a collected or cancelled repair
- `GET /api/repairs/:id/quote` – the latest quote, 404 if there is none; `GET /api/repairs/:id` also returns it as `quote` (or `null`)
- `GET /api/quotes/:code` – public, no sign-in: only that quote (number, problem, bike brand and model, lines, labour, subtotal, VAT, total, status, remark). No customer name, phone number, e-mail address, ids or other repairs. Unknown codes return 404
- `POST /api/quotes/:code/decision` – body `{decision: "approve"|"decline", remark?}` (remark up to 500 characters). A decision is final: a second one returns 409, as does a quote whose repair changed since it was made

The code is 32 random bytes (`crypto/rand`), 43 URL-safe characters. The customer opens `/quote/:code`, reads the quote and approves or declines it with an optional remark.

**Approval rule:** a repair whose total including 21% VAT is above 100.00 euro can only go to `in_repair` with an approved quote that is still valid; otherwise `PATCH /api/repairs/:id/status` returns 409 with `field: "status"`. Totals of 100.00 euro or less need no quote (with whole cents the total jumps from 99.99 to 100.01 euro, so 100.00 itself cannot occur for parts and labour). The rule is checked when the repair moves to `in_repair` (also from `waiting_for_parts`); a repair that is already `in_repair` stays there when its total rises later. A declined quote does not count. An approval is only valid while the repair still has exactly the parts, quantities, prices and labour of the quote, so any change to them makes it outdated; changing them back makes the same approval count again.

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

## My day

`/my-day` is a phone view for a mechanic (designed for a 390 by 844 screen). Pick yourself in the Mechanic select; the choice is kept in `localStorage` (`myDayMechanic`) and in the URL (`?mechanic=mech-2`, which wins over the stored choice). The page lists only that mechanic's open repairs (received, diagnosed, waiting for parts, in repair, ready): in repair first, then diagnosed, received, waiting for parts and ready, oldest first within a status. Each card shows the repair number (a link to `/repairs/:id`), the bike, the problem and the status, with one large button that moves the repair forward: Received → "Mark as Diagnosed", Diagnosed and Waiting for parts → "Mark as In repair", In repair → "Mark as Ready", Ready → "Mark as Collected". Cancelling and "Waiting for parts" stay on the repair order page.

A tap reads the repair again, sends `PATCH /api/repairs/:id/status` with the `If-Match` ETag of that read and updates the card only with what the server confirmed. A stale card or a 412 shows "This repair was changed by someone else. Your change was not saved." with the current status; a 409 (for example the approval rule: a total above 100.00 euro including VAT needs an approved quote before `in_repair`) or a network error shows the message on that card and leaves it unchanged. Buttons, links and the select are at least 44 by 44 px, the next-step button is at least 48 px high and text is at least 16 px.

## Repair order page

`/repairs/:id` shows one repair: number, problem, status, bike, owner, mechanic, the status history, only the next statuses the API allows (buttons), and the parts and labour with a running total in euros. Each card on the Workshop board links to its repair page.

When a change is refused because someone else changed the repair first (412), the page shows an alert "This repair was changed by someone else. Your change was not saved." with what changed (status, parts, labour, total in euros), shows the current repair, and keeps the values you typed (part and quantity, line quantity, labour minutes); a Save button next to a kept value saves it again. Other refusals (409) keep their own message.

## Reports page

`/reports` (the Reports link in the navigation) shows how long repairs take, from `GET /api/reports/turnaround` `{timezone, weeks, steps, totalRepairs, longestStatus}`.

- **Opening calendar:** the workshop is closed every Sunday and, from 1 November up to and including the last day of February, on Saturdays. Public holidays are not taken into account. Days are Amsterdam days (Europe/Amsterdam). The rule lives in one place, `api/calendar.go` (`IsOpenDay`, `OpenDuration`), so other features (such as planning) can reuse it.
- **Turnaround** of a repair runs from `createdAt` (received) to the moment it first became `ready`, leaving out all time on closed days, in days of 24 hours.
- **Weekly figure:** the average over the repairs that became ready in that week (Monday to Sunday), for the last 12 weeks including the current one, oldest first. A week without such repairs has `averageDays: null` and is shown as "No data", not as 0. Repairs cancelled before they became ready do not count; repairs cancelled or collected after ready do.
- **Time per step:** the average time per repair spent in Received, Diagnosed, Waiting for parts and In repair (repeated visits are added up), measured the same way. The longest step (all tied steps) is flagged `longest` and shown with the text "Longest" as well as a colour.
- With no counted repairs the page shows a message instead of a chart.

## Global search

The header of every page has a "Search everything" box. Type at least 2 characters to find repairs, bikes and customers (by name, phone, email, brand, model, frame number, repair number or problem text). Press `/` anywhere to focus it, use ArrowUp/ArrowDown to pick a result, Enter to open it and Escape to clear it. A repair opens `/repairs/:id`; a bike or customer opens `/customers` filtered by its frame number or name.

## Languages

The navigation bar has an NL / EN switch (the customer's quote page, which has no navigation bar, has the same switch in a thin bar). It changes every text, date, number and amount at once, without a page reload, and the choice is kept in `localStorage` under the key `locale`.

- First visit: a browser language that starts with `nl` (`nl`, `nl-NL`, `nl-BE`) gives Dutch; anything else gives English. A stored choice always wins.
- `<html lang>` and the page title follow the active language.
- Money, numbers and dates go through `Intl` for the active language (`nl-NL` and `en-GB`): 123450 cents is `€ 1.234,50` in Dutch and `€1,234.50` in English. Use `formatMoney`, `formatNumber`, `formatDate` and `formatDateTime` from `web/src/i18n`, never hand-made formats.
- Texts live in `web/src/i18n/messages/en.ts` and `nl.ts` as flat dotted keys. Add a key to `en.ts` first; `nl.ts` is typed from it, so the build fails until the Dutch text exists. `web/src/i18n/i18n.spec.ts` also fails for a key (or `{placeholder}`) that exists in only one language, and `web/src/i18n/sources.spec.ts` fails for plain text in a `.vue` template. Use `t('key', { name })` in components.
- Texts that the API returns (error messages) are shown as returned. Status values, bike types and quote states are translated by the client.
- The CSV file format does not depend on the language: headers stay `sku,name,price,stock,minimum`, and prices `12.50` and `12,50` are read in both languages.

## Walkthrough

A day in the workshop: one repair from the counter to collection. `e2e/workshop-day.spec.ts` drives every step through the web app and takes the screenshots below (English, with the data of that test run).

1. Check in the bike at the counter.
   ![Check-in: the repair is registered](docs/screenshots/workshop-day-01-check-in.png)
2. Plan the repair on a mechanic and a day.
   ![Plan: 2 hours on the planning grid](docs/screenshots/workshop-day-02-plan.png)
3. Add a part and labour on the repair order page.
   ![Part and labour: running total of 110.00 euro](docs/screenshots/workshop-day-03-part-and-labour.png)
4. The customer approves the quote through the link.
   ![Quote approved by the customer](docs/screenshots/workshop-day-04-quote-approved.png)
5. Finish the repair: status Ready.
   ![Ready](docs/screenshots/workshop-day-05-ready.png)
6. The customer collects the bike: status Collected.
   ![Collected](docs/screenshots/workshop-day-06-collected.png)

To regenerate them, run `npx playwright test e2e/workshop-day.spec.ts` and copy `e2e/screenshots/workshop-day-*.png` to `docs/screenshots/`. The spec also attaches them to the Playwright report.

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
