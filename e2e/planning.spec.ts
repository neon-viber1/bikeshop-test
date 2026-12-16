import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shotDir = () => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  return d
}
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(shotDir(), name), fullPage: true })

// Every test plans in a week of its own (far from today), so the tests do not depend on
// the current date or on each other, although they share one API with the other specs.
interface Repair { id: string; number: string; mechanicId: string; urgent: boolean }

async function mkRepair(request: APIRequestContext, urgent = false) {
  const res = await request.post('/api/repairs', { data: { bikeId: 'b24', description: 'e2e planning', urgent } })
  expect(res.status()).toBe(201)
  return (await res.json()) as Repair
}
const etagOf = async (request: APIRequestContext, id: string) => (await request.get(`/api/repairs/${id}`)).headers()['etag']

async function plan(request: APIRequestContext, id: string, mechanicId: string, date: string, hours: number) {
  return request.put(`/api/repairs/${id}/plan`, {
    data: { mechanicId, date, hours },
    headers: { 'If-Match': await etagOf(request, id) },
  })
}
async function cell(request: APIRequestContext, week: string, mechanicId: string, date: string) {
  const w = await (await request.get(`/api/planning?week=${week}`)).json()
  return w.mechanics.find((m: any) => m.id === mechanicId).days.find((d: any) => d.date === date)
}
const grid = (page: Page, mech: string, date: string) => page.getByTestId(`planning-cell-${mech}-${date}`)

async function uiPlan(page: Page, opts: { repair: Repair; mechanic: string; date: string; hours: string }) {
  await page.getByTestId('plan-repair-select').selectOption(opts.repair.id)
  await page.getByTestId('plan-mechanic').selectOption(opts.mechanic)
  await page.getByTestId('plan-day').selectOption(opts.date)
  await page.getByTestId('plan-hours').fill(opts.hours)
  await page.getByTestId('plan-submit').click()
}

// Monday of the current week in Europe/Amsterdam, as the API computes it
function currentMonday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const [y, m, d] = parts.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7))
  return t.toISOString().slice(0, 10)
}
const addDays = (date: string, n: number) => {
  const t = new Date(date + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

test('AC1: Planning page shows Monday to Saturday, a row per mechanic and week navigation', async ({ page, request }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Planning' }).click()
  await expect(page).toHaveURL(/\/planning$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Planning' })).toBeVisible()

  const monday = currentMonday()
  await expect(page.getByTestId('week-label')).toHaveText(`Week of ${monday}`)
  const heads = page.getByTestId('planning-grid').locator('thead th')
  await expect(heads).toHaveCount(7)
  for (const [i, name] of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].entries()) {
    await expect(page.getByTestId(`planning-day-${addDays(monday, i)}`)).toContainText(name)
  }
  const mechanics = await (await request.get('/api/mechanics')).json()
  await expect(page.getByTestId('planning-grid').locator('tbody tr')).toHaveCount(mechanics.length)
  for (const m of mechanics) await expect(page.getByRole('rowheader', { name: m.name })).toBeVisible()

  await page.getByTestId('week-next').click()
  await expect(page.getByTestId('week-label')).toHaveText(`Week of ${addDays(monday, 7)}`)
  await expect(page).toHaveURL(new RegExp(`week=${addDays(monday, 7)}`))
  await page.getByTestId('week-prev').click()
  await page.getByTestId('week-prev').click()
  await expect(page.getByTestId('week-label')).toHaveText(`Week of ${addDays(monday, -7)}`)
  await page.getByTestId('week-today').click()
  await expect(page.getByTestId('week-label')).toHaveText(`Week of ${monday}`)
  await expect(page).toHaveURL(/\/planning$/)
  await shot(page, '01-planning-week.png')
})

test('AC2: planning a repair on a mechanic and a day sets the repair\'s mechanic', async ({ page, request }) => {
  const week = '2027-06-07'
  const r = await mkRepair(request)
  expect(r.mechanicId).toBe('')
  await page.goto(`/planning?week=${week}`)
  await uiPlan(page, { repair: r, mechanic: 'mech-2', date: '2027-06-09', hours: '3' })
  await expect(page.getByTestId('planning-notice')).toContainText(`${r.number} is planned`)
  const c = grid(page, 'mech-2', '2027-06-09')
  await expect(c).toContainText(r.number)
  await expect(c.getByTestId('cell-hours')).toHaveText('3 / 8 h')

  const repair = await (await request.get(`/api/repairs/${r.id}`)).json()
  expect(repair.mechanicId).toBe('mech-2')
  expect(repair.plan).toMatchObject({ mechanicId: 'mech-2', date: '2027-06-09', hours: 3 })

  await page.getByRole('link', { name: r.number }).click()
  await expect(page.getByTestId('mechanic')).not.toHaveText('Unassigned')
  await expect(page.getByTestId('planned')).toHaveText('2027-06-09, 3 h')
  await shot(page, '02-planned-repair.png')
})

test('AC3: a non-urgent repair above 8 hours is refused with a reason, exactly 8 hours is accepted', async ({ page, request }) => {
  const week = '2027-07-05'
  const day = '2027-07-06'
  const [a, b, c, d] = [await mkRepair(request), await mkRepair(request), await mkRepair(request), await mkRepair(request)]
  await page.goto(`/planning?week=${week}`)
  await uiPlan(page, { repair: a, mechanic: 'mech-1', date: day, hours: '5' })
  await expect(grid(page, 'mech-1', day).getByTestId('cell-hours')).toHaveText('5 / 8 h')
  await uiPlan(page, { repair: b, mechanic: 'mech-1', date: day, hours: '3' })
  await expect(grid(page, 'mech-1', day).getByTestId('cell-hours')).toHaveText('8 / 8 h')
  await expect(page.getByTestId('planning-error')).toHaveCount(0)

  await uiPlan(page, { repair: c, mechanic: 'mech-1', date: day, hours: '1' })
  const err = page.getByTestId('planning-error')
  await expect(err).toBeVisible()
  await expect(err).toContainText('Not enough room')
  await expect(err).toContainText('8 h already planned')
  await expect(grid(page, 'mech-1', day).getByTestId('cell-hours')).toHaveText('8 / 8 h')

  // through the API: 409 and nothing stored
  const res = await plan(request, c.id, 'mech-1', day, 0.25)
  expect(res.status()).toBe(409)
  expect((await res.json()).field).toBe('hours')
  expect((await cell(request, week, 'mech-1', day)).plannedHours).toBe(8)
  expect((await (await request.get(`/api/repairs/${c.id}`)).json()).mechanicId).toBe('')
  // a single repair above 8 hours, and 6 + 3
  expect((await plan(request, d.id, 'mech-3', day, 8.25)).status()).toBe(409)
  expect((await plan(request, d.id, 'mech-3', day, 8)).status()).toBe(200)
  // another mechanic and another day are not affected
  expect((await plan(request, c.id, 'mech-2', day, 1)).status()).toBe(200)
  await shot(page, '03-eight-hour-limit.png')
})

test('AC4 and AC5: an urgent repair is accepted on a full day, the day is over-booked, and un-urgenting keeps the plan', async ({ page, request }) => {
  const week = '2027-08-02'
  const day = '2027-08-03'
  const first = await mkRepair(request)
  const urgent = await mkRepair(request, true)
  const later = await mkRepair(request)
  expect((await plan(request, first.id, 'mech-1', day, 8)).status()).toBe(200)

  await page.goto(`/planning?week=${week}`)
  await expect(page.getByTestId('plan-repair-select')).toContainText(`${urgent.number} – e2e planning (Urgent)`)
  await uiPlan(page, { repair: urgent, mechanic: 'mech-1', date: day, hours: '2' })
  await expect(page.getByTestId('planning-error')).toHaveCount(0)
  const c = grid(page, 'mech-1', day)
  await expect(c.getByTestId('cell-over')).toContainText('Over-booked: 10 h planned')
  await expect(c.getByTestId('cell-hours')).toHaveText('10 / 8 h')
  await expect(c.getByTestId('urgent-badge')).toContainText('Urgent')
  await expect(c).toContainText(first.number)
  await shot(page, '04-over-booked.png')

  // no more non-urgent repairs on the over-booked day; the existing plans did not move
  await uiPlan(page, { repair: later, mechanic: 'mech-1', date: day, hours: '0.25' })
  await expect(page.getByTestId('planning-error')).toContainText('Not enough room')
  expect((await plan(request, later.id, 'mech-1', day, 1)).status()).toBe(409)
  const f = await (await request.get(`/api/repairs/${first.id}`)).json()
  expect(f.plan).toMatchObject({ mechanicId: 'mech-1', date: day, hours: 8 })

  // an urgent repair is accepted again, still over-booked
  const urgent2 = await mkRepair(request, true)
  expect((await plan(request, urgent2.id, 'mech-1', day, 1)).status()).toBe(200)
  expect((await cell(request, week, 'mech-1', day)).plannedHours).toBe(11)

  // AC5: the urgent repair stops being urgent: the planning stays
  await page.goto(`/repairs/${urgent.id}`)
  await expect(page.getByTestId('urgent-badge')).toBeVisible()
  await page.getByTestId('urgent-toggle').click()
  await expect(page.getByTestId('urgent')).toContainText('No')
  await expect(page.getByTestId('planned')).toHaveText(`${day}, 2 h`)
  const after = await (await request.get(`/api/repairs/${urgent.id}`)).json()
  expect(after.urgent).toBe(false)
  expect(after.plan).toMatchObject({ mechanicId: 'mech-1', date: day, hours: 2 })
  expect((await cell(request, week, 'mech-1', day)).plannedHours).toBe(11)
  await shot(page, '05-not-urgent-keeps-plan.png')
})

test('AC6: Sundays and winter Saturdays are closed; nothing, not even urgent, can be planned there', async ({ page, request }) => {
  await page.goto('/planning?week=2027-01-04')
  const sat = grid(page, 'mech-1', '2027-01-09')
  await expect(sat).toContainText('Closed')
  await expect(sat.getByRole('button')).toHaveCount(0)
  await expect(page.getByTestId('plan-day').locator('option')).toHaveCount(5)
  await expect(grid(page, 'mech-1', '2027-01-08')).toContainText('0 / 8 h')
  await shot(page, '06-closed-saturday.png')

  const normal = await mkRepair(request)
  const urgent = await mkRepair(request, true)
  const closed = ['2027-01-09', '2026-11-07', '2026-12-26', '2027-02-27', '2028-02-26', '2027-06-13', '2027-01-10']
  for (const r of [normal, urgent]) {
    for (const date of closed) {
      const res = await plan(request, r.id, 'mech-1', date, 1)
      expect(res.status(), `${date} urgent=${r.urgent}`).toBe(409)
      expect((await res.json()).field).toBe('date')
    }
  }
  expect((await (await request.get(`/api/repairs/${urgent.id}`)).json()).plan).toBeNull()

  // open Saturdays: 31 October, the first Saturday of March, summer, and a Saturday plan works
  for (const date of ['2026-10-31', '2027-03-06', '2028-03-04', '2027-06-12']) {
    const r = await mkRepair(request)
    expect((await plan(request, r.id, 'mech-3', date, 1)).status(), date).toBe(200)
  }
  const w = await (await request.get('/api/planning?week=2026-11-02')).json()
  expect(w.days.at(-1)).toMatchObject({ date: '2026-11-07', open: false })
  const w2 = await (await request.get('/api/planning?week=2026-10-28')).json()
  expect(w2.days.at(-1)).toMatchObject({ date: '2026-10-31', open: true })

  await page.goto('/planning?week=2028-02-21')
  await expect(grid(page, 'mech-2', '2028-02-26')).toContainText('Closed')
  await page.goto('/planning?week=2027-03-01')
  await expect(grid(page, 'mech-2', '2027-03-06')).toContainText('0 / 8 h')
  await expect(grid(page, 'mech-2', '2027-03-06')).not.toContainText('Closed')
})

test('AC7: urgent can be set and changed on the repair page and is shown on the board and the planning', async ({ page, request }) => {
  const r = await mkRepair(request)
  expect(r.urgent).toBe(false)
  await page.goto(`/repairs/${r.id}`)
  await expect(page.getByTestId('urgent')).toContainText('No')
  await page.getByTestId('urgent-toggle').click()
  await expect(page.getByTestId('urgent-badge')).toContainText('Urgent')
  expect((await (await request.get(`/api/repairs/${r.id}`)).json()).urgent).toBe(true)

  await page.goto('/workshop')
  await expect(page.getByTestId(`card-${r.number}`).getByTestId('urgent-badge')).toContainText('Urgent')

  expect((await plan(request, r.id, 'mech-3', '2027-09-07', 2)).status()).toBe(200)
  await page.goto('/planning?week=2027-09-06')
  await expect(grid(page, 'mech-3', '2027-09-07').getByTestId('urgent-badge')).toContainText('Urgent')
  await shot(page, '07-urgent-on-board.png')

  await page.goto(`/repairs/${r.id}`)
  await page.getByTestId('urgent-toggle').click()
  await expect(page.getByTestId('urgent')).toContainText('No')
  await page.goto('/workshop')
  await expect(page.getByTestId(`card-${r.number}`).getByTestId('urgent-badge')).toHaveCount(0)
})

test('a cancelled repair no longer uses the mechanic\'s day', async ({ page, request }) => {
  const week = '2027-10-04'
  const day = '2027-10-05'
  const a = await mkRepair(request)
  const b = await mkRepair(request)
  expect((await plan(request, a.id, 'mech-2', day, 8)).status()).toBe(200)
  expect((await plan(request, b.id, 'mech-2', day, 1)).status()).toBe(409)
  const res = await request.patch(`/api/repairs/${a.id}/status`, {
    data: { status: 'cancelled' }, headers: { 'If-Match': await etagOf(request, a.id) },
  })
  expect(res.status()).toBe(200)
  await page.goto(`/planning?week=${week}`)
  await expect(grid(page, 'mech-2', day).getByTestId('cell-hours')).toHaveText('0 / 8 h')
  await expect(grid(page, 'mech-2', day)).not.toContainText(a.number)
  await uiPlan(page, { repair: b, mechanic: 'mech-2', date: day, hours: '8' })
  await expect(grid(page, 'mech-2', day).getByTestId('cell-hours')).toHaveText('8 / 8 h')
  await shot(page, '08-cancelled-frees-day.png')
})
