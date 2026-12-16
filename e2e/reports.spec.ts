import { test, expect } from './repair-request'
import type { Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name), fullPage: true })
}

const weeks = Array.from({ length: 12 }, (_, i) => {
  const start = new Date(Date.UTC(2026, 2, 30 + 7 * i))
  const end = new Date(start.getTime() + 6 * 86400000)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const has = ![2, 5, 9].includes(i)
  return { start: iso(start), end: iso(end), repairs: has ? 2 : 0, averageDays: has ? 1.25 + i * 0.3 : null }
})
const mocked = {
  timezone: 'Europe/Amsterdam', weeks, totalRepairs: 18, longestStatus: 'in_repair',
  steps: [
    { status: 'received', averageDays: 0.8, longest: false },
    { status: 'diagnosed', averageDays: 1.2, longest: false },
    { status: 'waiting_for_parts', averageDays: 2.1, longest: false },
    { status: 'in_repair', averageDays: 3.4, longest: true },
  ],
}

test('nav link opens the Reports page with 12 week bars', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Reports' }).click()
  await expect(page).toHaveURL(/\/reports$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible()
})

test('real API: a repair that became ready is counted, a cancelled one is not', async ({ page, request }) => {
  const report = async () => (await request.get('/api/reports/turnaround')).json()
  const before = await report()
  expect(before.weeks).toHaveLength(12)
  expect(before.steps.map((s: any) => s.status)).toEqual(['received', 'diagnosed', 'waiting_for_parts', 'in_repair'])

  const c = await (await request.post('/api/customers', { data: { name: 'Report Owner', phone: '0612345678' } })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Trek', model: 'Domane', frameNumber: `REP-${Date.now()}`, type: 'road' },
  })).json()
  const mk = async () => (await (await request.post('/api/repairs', { data: { bikeId: b.id, description: 'Report test' } })).json())
  const cancelled = await mk()
  expect((await request.patch(`/api/repairs/${cancelled.id}/status`, { data: { status: 'cancelled' } })).status()).toBe(200)
  expect((await report()).totalRepairs).toBe(before.totalRepairs)

  const r = await mk()
  for (const status of ['diagnosed', 'in_repair', 'ready']) {
    expect((await request.patch(`/api/repairs/${r.id}/status`, { data: { status } })).status()).toBe(200)
  }
  const after = await report()
  expect(after.totalRepairs).toBe(before.totalRepairs + 1)
  expect(after.weeks[11].repairs).toBe(before.weeks[11].repairs + 1)
  expect(after.weeks[11].averageDays).not.toBeNull()

  // cancelled after ready still counts
  const r2 = await mk()
  for (const status of ['diagnosed', 'in_repair', 'ready', 'cancelled']) {
    expect((await request.patch(`/api/repairs/${r2.id}/status`, { data: { status } })).status()).toBe(200)
  }
  expect((await report()).totalRepairs).toBe(before.totalRepairs + 2)

  await page.goto('/reports')
  await expect(page.getByTestId('week-bar')).toHaveCount(12)
  await expect(page.getByTestId('turnaround-chart')).toBeVisible()
  await shot(page, '02-reports-real-data.png')
})

test('weeks without ready repairs show No data and values have one decimal', async ({ page }) => {
  await page.route('**/api/reports/turnaround', (route) => route.fulfill({ json: mocked }))
  await page.goto('/reports')
  const bars = page.getByTestId('week-bar')
  await expect(bars).toHaveCount(12)
  expect(await bars.first().getAttribute('data-week')).toBe(weeks[0].start)
  expect(await bars.last().getAttribute('data-week')).toBe(weeks[11].start)
  await expect(page.getByTestId('week-nodata')).toHaveCount(3)
  await expect(page.getByTestId('week-value').first()).toHaveText('1.3')
  await expect(page.getByText('Working days of 24 h, Europe/Amsterdam; Sundays and winter Saturdays excluded.')).toBeVisible()
  await page.getByTestId('turnaround-chart').scrollIntoViewIfNeeded()
  await shot(page, '03-reports-no-data-weeks.png')
})

test('the longest step is marked with the text Longest', async ({ page }) => {
  await page.route('**/api/reports/turnaround', (route) => route.fulfill({ json: mocked }))
  await page.goto('/reports')
  const rows = page.getByTestId('step-row')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(3)).toContainText('In repair')
  await expect(rows.nth(3)).toContainText('3.4 days')
  await expect(rows.nth(3).getByTestId('longest-step')).toHaveText('Longest')
  await expect(page.getByTestId('longest-step')).toHaveCount(1)
  await rows.nth(3).scrollIntoViewIfNeeded()
  await shot(page, '04-reports-longest-step.png')
})

test('empty state replaces the chart when nothing became ready', async ({ page }) => {
  await page.route('**/api/reports/turnaround', (route) =>
    route.fulfill({ json: { ...mocked, totalRepairs: 0, weeks: weeks.map((w) => ({ ...w, repairs: 0, averageDays: null })) } }))
  await page.goto('/reports')
  await expect(page.getByText('No repairs became ready in the last 12 weeks yet.')).toBeVisible()
  await expect(page.getByTestId('turnaround-chart')).toHaveCount(0)
  await shot(page, '05-reports-empty.png')
})

test('error state offers Retry that recovers', async ({ page }) => {
  let fail = true
  await page.route('**/api/reports/turnaround', (route) => {
    if (fail) { fail = false; return route.fulfill({ status: 500, json: { error: 'Report unavailable' } }) }
    return route.fulfill({ json: mocked })
  })
  await page.goto('/reports')
  await expect(page.getByRole('alert')).toContainText('Report unavailable')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByTestId('week-bar')).toHaveCount(12)
  await shot(page, '06-reports-retry.png')
})
