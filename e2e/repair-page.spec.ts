import { test, expect } from './repair-request'
import type { APIRequestContext, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name) })
}

let counter = 0
const unique = () => `E2E-${Date.now()}-${process.pid}-${++counter}`

async function makeRepair(request: APIRequestContext, opts: { mechanicId?: string; email?: string } = {}) {
  const c = await (await request.post('/api/customers', {
    data: { name: 'Test Owner', phone: '0612345678', email: opts.email ?? 'owner@example.com' },
  })).json()
  const frame = unique()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Trek', model: 'Domane', frameNumber: frame, type: 'road' },
  })).json()
  const r = await (await request.post('/api/repairs', {
    data: { bikeId: b.id, description: 'Brake squeals and chain skips', ...(opts.mechanicId ? { mechanicId: opts.mechanicId } : {}) },
  })).json()
  return { repair: r, frame }
}

const setStatus = (request: APIRequestContext, id: string, status: string) =>
  request.patch(`/api/repairs/${id}/status`, { data: { status } })

const actionNames = async (page: Page) =>
  (await page.getByTestId('actions').getByRole('button').allTextContents()).map((s) => s.trim())

test('deep link shows problem, status, bike, owner and mechanic', async ({ page, request }) => {
  const mechs = await (await request.get('/api/mechanics')).json()
  const { repair, frame } = await makeRepair(request, { mechanicId: mechs[0].id })
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByRole('heading', { level: 1, name: `Repair ${repair.number}` })).toBeVisible()
  expect(repair.number).toMatch(/^R-\d{4}$/)
  await expect(page.getByText('Brake squeals and chain skips')).toBeVisible()
  await expect(page.getByTestId('status')).toContainText('Received')
  await expect(page.getByText('Trek Domane')).toBeVisible()
  await expect(page.getByText(frame)).toBeVisible()
  await expect(page.getByText('road', { exact: true })).toBeVisible()
  await expect(page.getByText('Test Owner')).toBeVisible()
  await expect(page.getByText('0612345678')).toBeVisible()
  await expect(page.getByText('owner@example.com')).toBeVisible()
  await expect(page.getByText(mechs[0].name, { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: `Repair ${repair.number}` })).toBeVisible()
  await shot(page, '01-repair-page.png')
})

test('unassigned repair and empty history', async ({ page, request }) => {
  const { repair } = await makeRepair(request, { email: '' })
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByText('Unassigned')).toBeVisible()
  await expect(page.getByText('No changes yet')).toBeVisible()
  await expect(page.getByText('–', { exact: true })).toBeVisible()
  await shot(page, '02-unassigned.png')
})

test('status change updates page without reload and survives reload', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  await expect.poll(() => actionNames(page)).toEqual(['Mark as Diagnosed', 'Cancel repair'])
  const marker = await page.evaluate(() => ((window as any).__noReload = 1))
  await page.getByRole('button', { name: 'Mark as Diagnosed' }).click()
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await expect(page.getByRole('list', { name: 'History' }).getByRole('listitem')).toHaveCount(1)
  await expect(page.getByRole('listitem').first()).toContainText('Received → Diagnosed')
  expect(await page.evaluate(() => (window as any).__noReload)).toBe(marker)
  await expect(page.getByText('No changes yet')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await expect(page.getByRole('list', { name: 'History' }).getByRole('listitem')).toHaveCount(1)
  await shot(page, '03-status-changed.png')
})

test('walk through the flow offering only allowed actions, oldest history first', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  const steps: [string, string[]][] = [
    ['Mark as Diagnosed', ['Mark as Waiting for parts', 'Mark as In repair', 'Cancel repair']],
    ['Mark as In repair', ['Mark as Waiting for parts', 'Mark as Ready', 'Cancel repair']],
    ['Mark as Waiting for parts', ['Mark as In repair', 'Cancel repair']],
    ['Mark as In repair', ['Mark as Waiting for parts', 'Mark as Ready', 'Cancel repair']],
    ['Mark as Ready', ['Mark as Collected', 'Cancel repair']],
    ['Mark as Collected', []],
  ]
  for (const [click, expected] of steps) {
    await page.getByRole('button', { name: click, exact: true }).click()
    await expect(page.getByTestId('status')).toContainText(click.replace('Mark as ', ''))
    expect(await actionNames(page)).toEqual(expected)
  }
  await expect(page.getByText('No further actions')).toBeVisible()
  const items = page.getByRole('list', { name: 'History' }).getByRole('listitem')
  await expect(items).toHaveCount(6)
  await expect(items.first()).toContainText('Received → Diagnosed')
  await expect(items.last()).toContainText('Ready → Collected')
  await shot(page, '04-collected.png')
})

test('cancelled repair offers no actions', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  await page.getByRole('button', { name: 'Cancel repair' }).click()
  await expect(page.getByTestId('status')).toContainText('Cancelled')
  await expect(page.getByText('No further actions')).toBeVisible()
  expect(await actionNames(page)).toEqual([])
  await shot(page, '05-cancelled.png')
})

test('double submit sends one request', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  let patches = 0
  await page.route('**/api/repairs/*/status', async (route) => {
    patches++
    await new Promise((r) => setTimeout(r, 400))
    await route.continue()
  })
  await page.goto(`/repairs/${repair.id}`)
  const btn = page.getByRole('button', { name: 'Mark as Diagnosed' })
  await btn.click()
  await expect(btn).toBeDisabled()
  await btn.dispatchEvent('click')
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  expect(patches).toBe(1)
})

test('refused change shows the error and refreshes actions', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByRole('button', { name: 'Mark as Diagnosed' })).toBeVisible()
  expect((await setStatus(request, repair.id, 'diagnosed')).ok()).toBeTruthy()
  await page.getByRole('button', { name: 'Mark as Diagnosed' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  expect(await actionNames(page)).toEqual(['Mark as Waiting for parts', 'Mark as In repair', 'Cancel repair'])
  await shot(page, '06-conflict.png')
})

test('unknown repair shows not found with link to workshop', async ({ page }) => {
  await page.goto('/repairs/r999999')
  await expect(page.getByText('Repair not found')).toBeVisible()
  await expect(page.getByRole('link', { name: /workshop/i }).last()).toHaveAttribute('href', '/workshop')
  await shot(page, '07-not-found.png')
})

test('failed load shows error with Retry; loading is indicated', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  let failed = false
  await page.route(`**/api/repairs/${repair.id}`, async (route) => {
    await new Promise((r) => setTimeout(r, 300))
    if (!failed) {
      failed = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server exploded"}' })
    } else await route.continue()
  })
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByText('Loading repair')).toBeVisible()
  await expect(page.getByText('server exploded')).toBeVisible()
  await shot(page, '08-error.png')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Repair ${repair.number}` })).toBeVisible()
})

test('workshop page links to the repair page', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto('/workshop')
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop' })).toBeVisible()
  await page.getByRole('link', { name: repair.number, exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/repairs/${repair.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: `Repair ${repair.number}` })).toBeVisible()
  await shot(page, '09-workshop-link.png')
})
