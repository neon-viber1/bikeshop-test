import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name) })
}

let counter = 0
async function makeRepair(request: APIRequestContext) {
  const n = `ETAG-${Date.now()}-${process.pid}-${++counter}`
  const c = await (await request.post('/api/customers', { data: { name: 'Etag Owner', phone: '0612345678' } })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Trek', model: 'Domane', frameNumber: n, type: 'road' },
  })).json()
  return (await (await request.post('/api/repairs', { data: { bikeId: b.id, description: 'Chain skips' } })).json()) as { id: string }
}

test('the repair page changes the status with the ETag of its last read (AC1, AC5)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const etag1 = (await request.get(`/api/repairs/${r.id}`)).headers()['etag']
  expect(etag1).toMatch(/^"\d+"$/)
  await page.goto(`/repairs/${r.id}`)
  await page.getByRole('button', { name: 'Mark as Diagnosed' }).click()
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await page.getByRole('button', { name: 'Mark as In repair' }).click()
  await expect(page.getByTestId('status')).toContainText('In repair')
  expect((await request.get(`/api/repairs/${r.id}`)).headers()['etag']).not.toBe(etag1)
  await shot(page, '01-etag-status-change.png')
})

test('a change without or with an outdated If-Match is refused and changes nothing (AC2, AC3)', async ({ page, request }) => {
  const r = await makeRepair(request)
  const url = `/api/repairs/${r.id}/status`
  const first = await request.get(`/api/repairs/${r.id}`)
  const e1 = first.headers()['etag']
  const noHeader = await request.patch(url, { data: { status: 'diagnosed' } })
  expect(noHeader.status()).toBe(428)
  expect((await noHeader.json()).field).toBe('If-Match')
  expect((await request.patch(url, { data: { status: 'diagnosed' }, headers: { 'If-Match': e1 } })).status()).toBe(200)
  const cur = await request.get(`/api/repairs/${r.id}`)
  const stale = await request.patch(url, { data: { status: 'cancelled' }, headers: { 'If-Match': e1 } })
  expect(stale.status()).toBe(412)
  expect(stale.headers()['etag']).toBe(cur.headers()['etag'])
  expect(await stale.json()).toEqual(await cur.json())
  const after = await request.get(`/api/repairs/${r.id}`)
  expect(after.headers()['etag']).toBe(cur.headers()['etag'])
  expect(await after.json()).toEqual(await cur.json())
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await shot(page, '03-refused-changes-nothing.png')
})

test('a page that was open while someone else changed the repair shows the refusal (AC2, AC5)', async ({ page, request }) => {
  const r = await makeRepair(request)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('status')).toContainText('Received')
  const etag = (await request.get(`/api/repairs/${r.id}`)).headers()['etag']
  expect((await request.patch(`/api/repairs/${r.id}/status`, { data: { status: 'diagnosed' }, headers: { 'If-Match': etag } })).status()).toBe(200)
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByRole('alert')).toContainText(/changed by someone else/i)
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await shot(page, '02-stale-page-refused.png')
})
