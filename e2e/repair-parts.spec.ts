import { test, expect } from './repair-request'
import type { APIRequestContext, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name), fullPage: true })
}

let counter = 0
const unique = () => `E2E-P-${Date.now()}-${process.pid}-${++counter}`

async function makeRepair(request: APIRequestContext) {
  const c = await (await request.post('/api/customers', { data: { name: 'Parts Owner', phone: '0612345678' } })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Trek', model: 'Domane', frameNumber: unique(), type: 'road' },
  })).json()
  return (await (await request.post('/api/repairs', { data: { bikeId: b.id, description: 'Needs new pads' } })).json()) as {
    id: string
    number: string
  }
}

async function makePart(request: APIRequestContext, stock: number, priceCents = 1250) {
  const sku = unique()
  const p = await (await request.post('/api/parts', {
    data: { sku, name: `Pad ${sku}`, priceCents, stock, minimumStock: 0 },
  })).json()
  return p as { id: string; sku: string; name: string }
}

const stockOf = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/parts/${id}`)).json()).stock as number
const setStatus = (request: APIRequestContext, id: string, status: string) =>
  request.patch(`/api/repairs/${id}/status`, { data: { status } })

async function addViaUi(page: Page, part: { id: string }, qty: number) {
  await page.getByTestId('part-select').selectOption(part.id)
  await page.getByTestId('new-part-qty').fill(String(qty))
  await page.getByTestId('add-part').click()
}

test('adding a part lowers stock at once and shows the line and running total (AC1, AC8)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 10)
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByTestId('running-total')).toHaveText('€0.00')
  const marker = await page.evaluate(() => ((window as any).__noReload = 1))
  await addViaUi(page, part, 3)
  const row = page.getByTestId('part-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(part.name)
  await expect(row).toContainText('€12.50')
  await expect(page.getByTestId('line-total')).toHaveText('€37.50')
  await expect(page.getByTestId('running-total')).toHaveText('€37.50')
  expect(await stockOf(request, part.id)).toBe(7)
  expect(await page.evaluate(() => (window as any).__noReload)).toBe(marker)
  await page.getByTestId('labour-minutes').selectOption('30')
  await expect(page.getByTestId('running-total')).toHaveText('€67.50')
  await page.reload()
  await expect(page.getByTestId('running-total')).toHaveText('€67.50')
  await shot(page, '10-parts-added.png')
})

test('labour is booked in 15 minute steps at 60 euro per hour (AC7, AC8)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  const options = await page.getByTestId('labour-minutes').locator('option').allTextContents()
  expect(options.slice(0, 4)).toEqual(['0 min', '15 min', '30 min', '45 min'])
  for (const [minutes, total] of [['15', '€15.00'], ['45', '€45.00'], ['60', '€60.00'], ['0', '€0.00']]) {
    await page.getByTestId('labour-minutes').selectOption(minutes)
    await expect(page.getByTestId('labour-total')).toHaveText(total)
    await expect(page.getByTestId('running-total')).toHaveText(total)
  }
  await page.getByTestId('labour-minutes').selectOption('45')
  await expect(page.getByTestId('running-total')).toHaveText('€45.00')
  for (const minutes of [10, -15, 7, 1.5]) {
    const res = await request.put(`/api/repairs/${repair.id}/labour`, { data: { minutes } })
    expect(res.status(), `minutes ${minutes}`).toBe(400)
  }
  const ok = await request.put(`/api/repairs/${repair.id}/labour`, { data: { minutes: 90 } })
  expect((await ok.json()).labour.totalCents).toBe(9000)
  await shot(page, '11-labour.png')
})

test('adding more than the stock shows the message and changes nothing (AC2)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 2)
  await page.goto(`/repairs/${repair.id}`)
  await addViaUi(page, part, 3)
  await expect(page.getByTestId('parts-error')).toContainText('not enough stock')
  await expect(page.getByTestId('parts-error')).toContainText('2 available')
  await expect(page.getByTestId('part-row')).toHaveCount(0)
  expect(await stockOf(request, part.id)).toBe(2)
  const res = await request.post(`/api/repairs/${repair.id}/parts`, { data: { partId: part.id, quantity: 3 } })
  expect(res.status()).toBe(409)
  // increasing an existing line beyond stock is refused as well
  await addViaUi(page, part, 1)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await page.getByTestId('part-qty-input').fill('5')
  await page.getByTestId('part-qty-input').dispatchEvent('change')
  await expect(page.getByTestId('parts-error')).toContainText('1 available')
  await expect(page.getByTestId('part-qty-input')).toHaveValue('1')
  expect(await stockOf(request, part.id)).toBe(1)
  await shot(page, '12-stock-error.png')
})

test('lowering a quantity or removing a part returns exactly that amount (AC3, AC8)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 10)
  await page.goto(`/repairs/${repair.id}`)
  await addViaUi(page, part, 5)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  expect(await stockOf(request, part.id)).toBe(5)
  await page.getByTestId('part-qty-input').fill('2')
  await page.getByTestId('part-qty-input').dispatchEvent('change')
  await expect(page.getByTestId('running-total')).toHaveText('€25.00')
  expect(await stockOf(request, part.id)).toBe(8)
  await page.getByRole('button', { name: `Remove ${part.name}` }).click()
  await expect(page.getByTestId('part-row')).toHaveCount(0)
  await expect(page.getByTestId('running-total')).toHaveText('€0.00')
  expect(await stockOf(request, part.id)).toBe(10)
  await shot(page, '13-part-removed.png')
})

test('moving to ready leaves the stock alone, cancelling from ready returns it once (AC4, AC5)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 10)
  await page.goto(`/repairs/${repair.id}`)
  await addViaUi(page, part, 4)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  for (const [button, status] of [['Mark as Diagnosed', 'Diagnosed'], ['Mark as In repair', 'In repair'], ['Mark as Ready', 'Ready']]) {
    await page.getByRole('button', { name: button, exact: true }).click()
    await expect(page.getByTestId('status')).toContainText(status)
    expect(await stockOf(request, part.id)).toBe(6)
  }
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByTestId('status')).toContainText('Cancelled')
  expect(await stockOf(request, part.id)).toBe(10)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await expect(page.getByTestId('part-row')).toContainText(part.name)
  expect((await setStatus(request, repair.id, 'cancelled')).status()).toBe(409)
  expect(await stockOf(request, part.id)).toBe(10)
  await shot(page, '14-cancelled-from-ready.png')
})

test('cancelling from received returns the parts as well (AC5)', async ({ request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 5)
  expect((await request.post(`/api/repairs/${repair.id}/parts`, { data: { partId: part.id, quantity: 5 } })).status()).toBe(201)
  expect(await stockOf(request, part.id)).toBe(0)
  expect((await setStatus(request, repair.id, 'cancelled')).ok()).toBeTruthy()
  expect(await stockOf(request, part.id)).toBe(5)
})

for (const finish of ['cancelled', 'collected']) {
  test(`a ${finish} repair has no edit controls and refuses changes (AC6)`, async ({ page, request }) => {
    const repair = await makeRepair(request)
    const part = await makePart(request, 10)
    const added = await request.post(`/api/repairs/${repair.id}/parts`, { data: { partId: part.id, quantity: 2 } })
    const line = (await added.json()).parts[0].id
    const path = finish === 'cancelled' ? ['cancelled'] : ['diagnosed', 'in_repair', 'ready', 'collected']
    for (const s of path) expect((await setStatus(request, repair.id, s)).ok()).toBeTruthy()
    await page.goto(`/repairs/${repair.id}`)
    await expect(page.getByTestId('part-row')).toHaveCount(1)
    await expect(page.getByTestId('locked-note')).toBeVisible()
    for (const t of ['part-select', 'new-part-qty', 'add-part', 'part-qty-input', 'labour-minutes']) {
      await expect(page.getByTestId(t)).toHaveCount(0)
    }
    await expect(page.getByRole('button', { name: /Remove/ })).toHaveCount(0)
    const base = `/api/repairs/${repair.id}`
    expect((await request.post(`${base}/parts`, { data: { partId: part.id, quantity: 1 } })).status()).toBe(409)
    expect((await request.patch(`${base}/parts/${line}`, { data: { quantity: 1 } })).status()).toBe(409)
    expect((await request.delete(`${base}/parts/${line}`)).status()).toBe(409)
    expect((await request.put(`${base}/labour`, { data: { minutes: 15 } })).status()).toBe(409)
    expect(await stockOf(request, part.id)).toBe(finish === 'cancelled' ? 10 : 8)
    await shot(page, `15-${finish}-read-only.png`)
  })
}

test('every stock change is in the history with the repair number (AC9)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 10)
  await page.goto(`/repairs/${repair.id}`)
  await addViaUi(page, part, 3)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await page.getByTestId('part-qty-input').fill('1')
  await page.getByTestId('part-qty-input').dispatchEvent('change')
  await expect(page.getByTestId('line-total')).toHaveText('€12.50')
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByTestId('status')).toContainText('Cancelled')
  const hist = await (await request.get(`/api/parts/${part.id}/stock-history`)).json()
  expect(hist.map((h: any) => [h.delta, h.reason])).toEqual([
    [1, repair.number],
    [2, repair.number],
    [-3, repair.number],
  ])
  expect(repair.number).toMatch(/^R-\d{4}$/)
  await shot(page, '16-stock-history.png')
})

test('two repairs racing for the last piece: exactly one gets it (AC10)', async ({ page, request }) => {
  const part = await makePart(request, 1)
  const repairs = await Promise.all([makeRepair(request), makeRepair(request), makeRepair(request)])
  const results = await Promise.all(
    repairs.map((r) => request.post(`/api/repairs/${r.id}/parts`, { data: { partId: part.id, quantity: 1 } })),
  )
  expect(results.map((r) => r.status()).sort()).toEqual([201, 409, 409])
  expect(await stockOf(request, part.id)).toBe(0)
  const winner = repairs[results.findIndex((r) => r.status() === 201)]
  await page.goto(`/repairs/${winner.id}`)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await shot(page, '17-last-piece.png')
})

test('a failing parts list does not break the repair page (AC1)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  await page.route('**/api/parts', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"parts down"}' }))
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByText(repair.number).first()).toBeVisible()
  await expect(page.getByTestId('parts-list-error')).toContainText('parts down')
  await expect(page.getByRole('button', { name: 'Cancel repair' })).toBeVisible()
  await shot(page, '18-parts-list-failed.png')
})
