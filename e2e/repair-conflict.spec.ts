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
const unique = () => `E2E-C-${Date.now()}-${process.pid}-${++counter}`
const MESSAGE = 'This repair was changed by someone else. Your change was not saved.'

async function makeRepair(request: APIRequestContext) {
  const c = await (await request.post('/api/customers', { data: { name: 'Connie Conflict', phone: '0612345678' } })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Batavus', model: 'Clash', frameNumber: unique(), type: 'city' },
  })).json()
  return (await (await request.post('/api/repairs', { data: { bikeId: b.id, description: 'Loose pedal' } })).json()) as { id: string }
}
async function makePart(request: APIRequestContext, stock = 20) {
  const sku = unique()
  return (await (await request.post('/api/parts', {
    data: { sku, name: `Pedal ${sku}`, priceCents: 1000, stock, minimumStock: 0 },
  })).json()) as { id: string; name: string }
}
const get = async (request: APIRequestContext, url: string) => (await request.get(url)).json()
const apiLabour = (request: APIRequestContext, id: string, minutes: number) =>
  request.put(`/api/repairs/${id}/labour`, { data: { minutes } })
const apiAdd = async (request: APIRequestContext, id: string, partId: string, quantity: number) =>
  (await (await request.post(`/api/repairs/${id}/parts`, { data: { partId, quantity } })).json()) as { parts: { id: string }[] }
const notice = (page: Page) => page.getByTestId('conflict-notice')

test('a status click after someone else changed the repair is refused with a notice and the current state (AC1, AC2, AC3, AC6)', async ({ page, request }) => {
  const r = await makeRepair(request)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('status')).toContainText('Received')
  await request.patch(`/api/repairs/${r.id}/status`, { data: { status: 'diagnosed' } })
  await apiLabour(request, r.id, 15)
  const before = await get(request, `/api/repairs/${r.id}`)
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(notice(page)).toHaveAttribute('role', 'alert')
  await expect(notice(page)).toContainText(MESSAGE)
  await expect(notice(page)).toContainText('Status: Received → Diagnosed')
  await expect(notice(page)).toContainText('Labour: 0 min → 15 min')
  await expect(notice(page)).toContainText('Total: €0.00 → €15.00')
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await expect(page.getByRole('list', { name: 'History' })).toContainText('Received → Diagnosed')
  await expect(page.getByTestId('labour-minutes')).toHaveValue('15')
  await expect(page.getByTestId('running-total')).toHaveText('€15.00')
  // the refused click changed nothing on the server
  expect(await get(request, `/api/repairs/${r.id}`)).toEqual(before)
  await shot(page, 'conflict-01-status.png')
  // the next attempt uses the new ETag, succeeds, and the notice goes away
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByTestId('status')).toContainText('Cancelled')
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('add part keeps the typed part and quantity, and saving again succeeds once (AC4, AC5, AC6, AC7)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const part = await makePart(request, 20)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('part-select')).toBeVisible()
  await page.getByTestId('part-select').selectOption(part.id)
  await page.getByTestId('new-part-qty').fill('3')
  await apiLabour(request, r.id, 30)
  const before = await get(request, `/api/repairs/${r.id}`)
  await page.getByTestId('add-part').click()
  await expect(notice(page)).toContainText(MESSAGE)
  await expect(notice(page)).toContainText('Labour: 0 min → 30 min')
  await expect(page.getByTestId('new-part-qty')).toHaveValue('3')
  await expect(page.getByTestId('part-select')).toHaveValue(part.id)
  await expect(page.getByTestId('part-row')).toHaveCount(0)
  await expect(page.getByTestId('labour-minutes')).toHaveValue('30')
  expect(await get(request, `/api/repairs/${r.id}`)).toEqual(before)
  expect((await get(request, `/api/parts/${part.id}`)).stock).toBe(20)
  await shot(page, 'conflict-02-add-part.png')
  await page.getByTestId('add-part').click()
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await expect(notice(page)).toHaveCount(0)
  expect((await get(request, `/api/parts/${part.id}`)).stock).toBe(17)
  expect((await get(request, `/api/repairs/${r.id}`)).parts[0].quantity).toBe(3)
})

test('a typed line quantity stays after a refusal and is saved with the Save button (AC2, AC4, AC5, AC7)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const part = await makePart(request, 20)
  const withLine = await apiAdd(request, r.id, part.id, 1)
  const lineId = withLine.parts[0].id
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('part-qty-input')).toHaveValue('1')
  await request.patch(`/api/repairs/${r.id}/parts/${lineId}`, { data: { quantity: 2 } })
  const before = await get(request, `/api/repairs/${r.id}`)
  await page.getByTestId('part-qty-input').fill('4')
  await page.getByTestId('part-qty-input').blur()
  await expect(notice(page)).toContainText(MESSAGE)
  await expect(notice(page)).toContainText(`Quantity of ${part.name}: 1 → 2`)
  await expect(page.getByTestId('part-qty-input')).toHaveValue('4')
  expect(await get(request, `/api/repairs/${r.id}`)).toEqual(before)
  expect((await get(request, `/api/parts/${part.id}`)).stock).toBe(18)
  await shot(page, 'conflict-03-quantity.png')
  await page.getByTestId('save-qty').click()
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByTestId('part-qty-input')).toHaveValue('4')
  await expect(page.getByTestId('save-qty')).toHaveCount(0)
  expect((await get(request, `/api/repairs/${r.id}`)).parts[0].quantity).toBe(4)
  expect((await get(request, `/api/parts/${part.id}`)).stock).toBe(16)
})

test('typed labour minutes stay after a refusal and are saved with the Save button (AC2, AC4, AC5, AC7)', async ({ page, request }) => {
  const r = await makeRepair(request)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('labour-minutes')).toHaveValue('0')
  await apiLabour(request, r.id, 15)
  const before = await get(request, `/api/repairs/${r.id}`)
  await page.getByTestId('labour-minutes').selectOption('45')
  await expect(notice(page)).toContainText(MESSAGE)
  await expect(notice(page)).toContainText('Labour: 0 min → 15 min')
  await expect(page.getByTestId('labour-minutes')).toHaveValue('45')
  expect(await get(request, `/api/repairs/${r.id}`)).toEqual(before)
  await shot(page, 'conflict-04-labour.png')
  await page.getByTestId('save-labour').click()
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByTestId('labour-minutes')).toHaveValue('45')
  await expect(page.getByTestId('labour-total')).toHaveText('€45.00')
  expect((await get(request, `/api/repairs/${r.id}`)).labour.minutes).toBe(45)
})

test('removing a line that someone else already removed shows the notice and the refreshed parts (AC1, AC2, AC3, AC7)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const part = await makePart(request, 20)
  const other = await makePart(request, 20)
  const lineId = (await apiAdd(request, r.id, part.id, 2)).parts[0].id
  await apiAdd(request, r.id, other.id, 1)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('part-row')).toHaveCount(2)
  await request.delete(`/api/repairs/${r.id}/parts/${lineId}`)
  const before = await get(request, `/api/repairs/${r.id}`)
  await page.getByRole('button', { name: `Remove ${other.name}` }).click()
  await expect(notice(page)).toContainText(MESSAGE)
  await expect(notice(page)).toContainText(`Part removed: ${part.name}`)
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  expect(await get(request, `/api/repairs/${r.id}`)).toEqual(before)
  expect((await get(request, `/api/parts/${other.id}`)).stock).toBe(19)
  await shot(page, 'conflict-05-remove.png')
  // with the new ETag the removal now goes through
  await page.getByRole('button', { name: `Remove ${other.name}` }).click()
  await expect(page.getByTestId('part-row')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
})

test('the notice lists a part added by someone else and can be dismissed (AC2, AC5)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const part = await makePart(request, 20)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('status')).toContainText('Received')
  await apiAdd(request, r.id, part.id, 2)
  await page.getByRole('button', { name: 'Mark as Diagnosed' }).click()
  await expect(notice(page)).toContainText(`Part added: ${part.name} × 2`)
  await expect(notice(page)).toContainText('Total: €0.00 → €20.00')
  await expect(page.getByTestId('part-row')).toHaveCount(1)
  await shot(page, 'conflict-07-added-part-listed.png')
  await page.getByTestId('conflict-dismiss').click()
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByTestId('status')).toContainText('Received')
  await shot(page, 'conflict-08-dismissed.png')
})

test('a 409 refusal keeps its own message and is not shown as a conflict (AC8)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const part = await makePart(request, 2)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('part-select')).toBeVisible()
  await page.getByTestId('part-select').selectOption(part.id)
  await page.getByTestId('new-part-qty').fill('5')
  await page.getByTestId('add-part').click()
  await expect(page.getByTestId('parts-error')).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(page.getByTestId('parts-error')).not.toContainText('changed by someone else')
  expect((await get(request, `/api/parts/${part.id}`)).stock).toBe(2)
  await shot(page, 'conflict-06-409-not-a-conflict.png')
})
