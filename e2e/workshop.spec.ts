import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shotDir = () => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  return d
}
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(shotDir(), name) })

const COLUMNS = [
  ['received', 'Received'],
  ['diagnosed', 'Diagnosed'],
  ['waiting_for_parts', 'Waiting for parts'],
  ['in_repair', 'In repair'],
  ['ready', 'Ready'],
] as const

interface Repair { id: string; number: string; bikeId: string; status: string; mechanicId: string }

async function createRepair(request: APIRequestContext, opts: { bikeId?: string; mechanicId?: string; path?: string[] } = {}) {
  const res = await request.post('/api/repairs', {
    data: { bikeId: opts.bikeId ?? 'b1', description: 'e2e repair', ...(opts.mechanicId ? { mechanicId: opts.mechanicId } : {}) },
  })
  expect(res.status()).toBe(201)
  const repair: Repair = await res.json()
  for (const status of opts.path ?? []) {
    // newer API versions require the current ETag in If-Match
    const etag = (await request.get(`/api/repairs/${repair.id}`)).headers()['etag']
    const p = await request.patch(`/api/repairs/${repair.id}/status`, {
      data: { status },
      headers: etag ? { 'If-Match': etag } : {},
    })
    expect(p.ok()).toBeTruthy()
  }
  return repair
}

const column = (page: Page, status: string) => page.getByTestId(`column-${status}`)
const card = (page: Page, r: Repair) => page.getByTestId(`card-${r.number}`)
const openBoard = async (page: Page) => {
  await page.goto('/workshop')
  await expect(page.getByTestId('column-received')).toBeVisible()
}

test('AC1: nav opens the Workshop board with five columns and counts', async ({ page, request }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Workshop' }).click()
  await expect(page).toHaveURL(/\/workshop$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop' })).toBeVisible()
  const all: Repair[] = await (await request.get('/api/repairs')).json()
  for (const [status, label] of COLUMNS) {
    const col = column(page, status)
    await expect(col.getByRole('heading', { level: 2, name: new RegExp(`^${label}\\b`) })).toBeVisible()
    const expected = all.filter((r) => r.status === status).length
    await expect(col.getByTestId('count')).toHaveText(String(expected))
    await expect(col.getByRole('listitem')).toHaveCount(expected)
  }
  await shot(page, '01-board-columns.png')
})

test('AC2: card shows number, bike, customer and mechanic or Unassigned', async ({ page, request }) => {
  const assigned = await createRepair(request, { bikeId: 'b2', mechanicId: 'mech-2' })
  const unassigned = await createRepair(request, { bikeId: 'b3' })
  const bike = await (await request.get('/api/bikes/b2')).json()
  const bike3 = await (await request.get('/api/bikes/b3')).json()
  await openBoard(page)
  const a = card(page, assigned)
  await expect(a).toContainText(assigned.number)
  await expect(a).toContainText(`${bike.brand} ${bike.model}`)
  await expect(a).toContainText(bike.customer.name)
  await expect(a).toContainText('Noor Bakker')
  await expect(a).not.toContainText('Unassigned')
  const u = card(page, unassigned)
  await expect(u).toContainText(`${bike3.brand} ${bike3.model}`)
  await expect(u).toContainText(bike3.customer.name)
  await expect(u).toContainText('Unassigned')
  await shot(page, '02-card-details.png')
})

test('AC3: drag marks unavailable columns, refuses drops there and moves on allowed drop', async ({ page, request }) => {
  const r = await createRepair(request)
  let patches = 0
  await page.route('**/api/repairs/*/status', (route) => { patches++; return route.continue() })
  await openBoard(page)
  const c = card(page, r)
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await c.dispatchEvent('dragstart', { dataTransfer: dt })
  await expect(column(page, 'diagnosed')).toHaveAttribute('data-drop', 'available')
  for (const s of ['received', 'waiting_for_parts', 'in_repair', 'ready']) {
    await expect(column(page, s)).toHaveAttribute('data-drop', 'unavailable')
    await expect(column(page, s)).toHaveAttribute('aria-disabled', 'true')
    await expect(column(page, s)).toContainText('Not available')
  }
  await shot(page, '03-drag-unavailable-columns.png')
  await column(page, 'ready').dispatchEvent('dragover', { dataTransfer: dt })
  await column(page, 'ready').dispatchEvent('drop', { dataTransfer: dt })
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toBeVisible()
  expect(patches).toBe(0)
  await c.dispatchEvent('dragend', { dataTransfer: dt })
  await expect(column(page, 'ready')).not.toHaveAttribute('data-drop', /.+/)

  // real pointer drag to an unavailable column is refused
  await c.locator('.bike').dragTo(column(page, 'in_repair'), { targetPosition: { x: 20, y: 20 } })
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toBeVisible()
  expect(patches).toBe(0)

  // real pointer drag to an allowed column moves the card
  await c.locator('.bike').dragTo(column(page, 'diagnosed'), { targetPosition: { x: 20, y: 20 } })
  await expect(column(page, 'diagnosed').getByTestId(`card-${r.number}`)).toBeVisible()
  await expect.poll(() => patches).toBe(1)
  const saved = await (await request.get(`/api/repairs/${r.id}`)).json()
  expect(saved.status).toBe('diagnosed')
  await shot(page, '04-drag-moved.png')
})

test('AC4: keyboard-only move is announced to screen readers', async ({ page, request }) => {
  const r = await createRepair(request)
  await openBoard(page)
  const live = page.getByRole('status')
  await expect(live).toHaveAttribute('aria-live', 'polite')
  await card(page, r).focus()
  await expect(card(page, r)).toBeFocused()
  await page.keyboard.press('Tab') // the repair number link
  await expect(page.getByRole('link', { name: r.number, exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  const btn = page.getByRole('button', { name: `Move ${r.number} to Diagnosed` })
  await expect(btn).toBeFocused()
  await expect(page.getByRole('button', { name: `Move ${r.number} to Ready` })).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(column(page, 'diagnosed').getByTestId(`card-${r.number}`)).toBeVisible()
  await expect(live).toHaveText(`${r.number} moved to Diagnosed`)
  await expect(card(page, r)).toBeFocused()
  // continue with the keyboard: Diagnosed -> In repair
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: `Move ${r.number} to In repair` })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(live).toHaveText(`${r.number} moved to In repair`)
  await expect(column(page, 'in_repair').getByTestId(`card-${r.number}`)).toBeVisible()
  await shot(page, '05-keyboard-move.png')
})

test('AC5: optimistic move rolls back with a reason on 409', async ({ page, request }) => {
  const r = await createRepair(request)
  let release!: () => void
  const gate = new Promise<void>((res) => { release = res })
  await page.route('**/api/repairs/*/status', async (route) => {
    await gate
    await route.fulfill({
      status: 409, contentType: 'application/json',
      body: JSON.stringify({ error: 'cannot change status from received to diagnosed', field: 'status', allowed: ['cancelled'] }),
    })
  })
  await openBoard(page)
  await page.getByRole('button', { name: `Move ${r.number} to Diagnosed` }).click()
  // moved before the API answered
  await expect(column(page, 'diagnosed').getByTestId(`card-${r.number}`)).toBeVisible()
  release()
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toBeVisible()
  await expect(column(page, 'diagnosed').getByTestId(`card-${r.number}`)).toHaveCount(0)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('cannot change status from received to diagnosed')
  await expect(page.getByRole('status')).toContainText('stayed in Received')
  await shot(page, '06-rollback-409.png')
})

test('AC5: optimistic move rolls back on network failure and server error', async ({ page, request }) => {
  const r = await createRepair(request)
  await page.route('**/api/repairs/*/status', (route) => route.abort('failed'))
  await openBoard(page)
  await page.getByRole('button', { name: `Move ${r.number} to Diagnosed` }).click()
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('could not be reached')

  await page.unroute('**/api/repairs/*/status')
  await page.route('**/api/repairs/*/status', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'internal error' }) }))
  await page.getByRole('button', { name: `Move ${r.number} to Diagnosed` }).click()
  await expect(page.getByRole('alert')).toContainText('internal error')
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toBeVisible()
  const saved = await (await request.get(`/api/repairs/${r.id}`)).json()
  expect(saved.status).toBe('received')
})

test('AC5: a card that went stale is refused (412), moves back to where the repair really is and says why', async ({ page, request }) => {
  const r = await createRepair(request)
  await openBoard(page)
  // someone else changes the repair after the board loaded
  const etag = (await request.get(`/api/repairs/${r.id}`)).headers()['etag']
  const other = await request.patch(`/api/repairs/${r.id}/status`, { data: { status: 'diagnosed' }, headers: { 'If-Match': etag } })
  expect(other.ok()).toBeTruthy()
  await page.getByRole('button', { name: `Move ${r.number} to Diagnosed` }).click()
  await expect(page.getByRole('alert')).toContainText('changed by someone else')
  await expect(column(page, 'diagnosed').getByTestId(`card-${r.number}`)).toBeVisible()
  await expect(column(page, 'received').getByTestId(`card-${r.number}`)).toHaveCount(0)
  await shot(page, '06b-stale-412.png')
})

test('AC5: a stale card whose repair was cancelled elsewhere is removed and the board says where it went', async ({ page, request }) => {
  const r = await createRepair(request)
  await openBoard(page)
  const etag = (await request.get(`/api/repairs/${r.id}`)).headers()['etag']
  const other = await request.patch(`/api/repairs/${r.id}/status`, { data: { status: 'cancelled' }, headers: { 'If-Match': etag } })
  expect(other.ok()).toBeTruthy()
  await page.getByRole('button', { name: `Move ${r.number} to Diagnosed` }).click()
  await expect(page.getByRole('alert')).toContainText('changed by someone else')
  await expect(page.getByRole('alert')).toContainText(`${r.number} is now cancelled and is no longer on the board`)
  await expect(page.getByRole('status')).toContainText('is now cancelled')
  await expect(card(page, r)).toHaveCount(0)
  await shot(page, '06c-stale-cancelled.png')
})

test('AC6: mechanic filter narrows cards and counts', async ({ page, request }) => {
  const mine = await createRepair(request, { mechanicId: 'mech-3', bikeId: 'b4' })
  const none = await createRepair(request, { bikeId: 'b5' })
  await openBoard(page)
  const filter = page.getByLabel('Mechanic')
  await expect(filter.locator('option')).toHaveText(['All', 'Unassigned', 'Sam Visser', 'Noor Bakker', 'Joris de Vries'])
  const board: Repair[] = await (await request.get('/api/repairs')).json()
  const check = async (label: string, pred: (r: Repair) => boolean) => {
    await filter.selectOption({ label })
    const expected = board.filter(pred)
    await expect(page.getByRole('listitem').filter({ has: page.locator('.number') })).toHaveCount(expected.length)
    for (const [status] of COLUMNS) {
      await expect(column(page, status).getByTestId('count')).toHaveText(String(expected.filter((r) => r.status === status).length))
    }
  }
  const onBoard = (r: Repair) => !['collected', 'cancelled'].includes(r.status)
  await check('All', onBoard)
  await check('Unassigned', (r) => onBoard(r) && !r.mechanicId)
  await expect(card(page, none)).toBeVisible()
  await expect(card(page, mine)).toHaveCount(0)
  await shot(page, '07-filter-unassigned.png')
  for (const [label, id] of [['Sam Visser', 'mech-1'], ['Noor Bakker', 'mech-2'], ['Joris de Vries', 'mech-3']]) {
    await check(label, (r) => onBoard(r) && r.mechanicId === id)
    await expect(page.locator('.mechanic', { hasNotText: label })).toHaveCount(0)
  }
  await expect(card(page, mine)).toBeVisible()
  await expect(card(page, none)).toHaveCount(0)
  await shot(page, '08-filter-mechanic.png')
})

test('AC7: collected and cancelled repairs are not shown', async ({ page, request }) => {
  const cancelled = await createRepair(request, { path: ['cancelled'] })
  const collected = await createRepair(request, { path: ['diagnosed', 'in_repair', 'ready', 'collected'] })
  const visibleOne = await createRepair(request)
  const urls: string[] = []
  page.on('request', (req) => { if (req.method() === 'GET' && req.url().includes('/api/repairs?')) urls.push(req.url()) })
  await openBoard(page)
  await expect(card(page, visibleOne)).toBeVisible()
  await expect(card(page, cancelled)).toHaveCount(0)
  await expect(card(page, collected)).toHaveCount(0)
  await expect(page.getByTestId('card-R-0001')).toHaveCount(0)
  await expect(page.getByTestId('card-R-0002')).toHaveCount(0)
  expect(urls.length).toBeGreaterThan(0)
  for (const u of urls) {
    expect(u).not.toContain('status=collected')
    expect(u).not.toContain('status=cancelled')
  }
  await shot(page, '09-no-collected-cancelled.png')
})
