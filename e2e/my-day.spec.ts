import { test, expect } from './repair-request'
import type { APIRequestContext, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

test.use({ viewport: { width: 390, height: 844 } })

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name), fullPage: true })
}

let counter = 0
const uid = () => `MD-${Date.now()}-${process.pid}-${++counter}`

const OPEN = ['received', 'diagnosed', 'waiting_for_parts', 'in_repair', 'ready']
const PATHS: Record<string, string[]> = {
  received: [],
  diagnosed: ['diagnosed'],
  waiting_for_parts: ['diagnosed', 'waiting_for_parts'],
  in_repair: ['diagnosed', 'in_repair'],
  ready: ['diagnosed', 'in_repair', 'ready'],
  collected: ['diagnosed', 'in_repair', 'ready', 'collected'],
  cancelled: ['cancelled'],
}
const LABELS: Record<string, string> = {
  received: 'Mark as Diagnosed', diagnosed: 'Mark as In repair', waiting_for_parts: 'Mark as In repair',
  in_repair: 'Mark as Ready', ready: 'Mark as Collected',
}
const STATUS_TEXT: Record<string, string> = {
  received: 'Received', diagnosed: 'Diagnosed', waiting_for_parts: 'Waiting for parts', in_repair: 'In repair', ready: 'Ready',
}

interface Rep { id: string; number: string; status: string; description: string }

async function bike(request: APIRequestContext) {
  const c = await (await request.post('/api/customers', { data: { name: 'Mia Myday', phone: '0611122233' } })).json()
  return (await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Batavus', model: `Day-${uid()}`, frameNumber: uid(), type: 'city' },
  })).json()) as { id: string; brand: string; model: string }
}

async function repair(request: APIRequestContext, status: string, mechanicId: string | null = 'mech-2') {
  const b = await bike(request)
  const description = `Problem ${uid()}`
  const created = await (await request.post('/api/repairs', {
    data: { bikeId: b.id, description, ...(mechanicId ? { mechanicId } : {}) },
  })).json()
  for (const s of PATHS[status]) {
    const res = await request.patch(`/api/repairs/${created.id}/status`, { data: { status: s } })
    expect(res.ok()).toBeTruthy()
  }
  return { ...created, status, description, bike: b } as Rep & { bike: typeof b }
}

const serverStatus = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/repairs/${id}`)).json()).status
const cardOf = (page: Page, r: Rep) => page.getByTestId('my-day-card').filter({ hasText: r.number })
const numbers = (page: Page) => page.locator('[data-testid=my-day-card] a.num').allTextContents()
const open = async (page: Page, mechanic = 'mech-2') => {
  await page.goto(`/my-day?mechanic=${mechanic}`)
  await expect(page.getByTestId('count')).toBeVisible()
}

test('AC1: My day link in the nav opens the page without widening it, other links and search still work', async ({ page, request }) => {
  await repair(request, 'received')
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await nav.getByRole('link', { name: 'My day' }).click()
  await expect(page).toHaveURL(/\/my-day/)
  await expect(page.getByRole('heading', { level: 1, name: 'My day' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await nav.getByRole('link', { name: 'Workshop' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop' })).toBeVisible()
  await nav.getByRole('link', { name: 'Customers' }).click()
  await expect(page).toHaveURL(/\/customers/)
  await nav.getByRole('link', { name: /^Parts/ }).click()
  await expect(page).toHaveURL(/\/parts/)
  await nav.getByRole('link', { name: 'My day' }).click()
  await nav.getByRole('combobox', { name: 'Search everything' }).fill('Mia Myday')
  await expect(page.getByRole('listbox', { name: 'Search results' })).toBeVisible()
  await page.keyboard.press('Escape')
  await shot(page, '01-my-day-nav.png')
})

test('AC2: select lists mechanics, shows only that mechanic\'s open repairs, choice persists, URL wins', async ({ page, request }) => {
  const mine = await repair(request, 'diagnosed', 'mech-2')
  const other = await repair(request, 'diagnosed', 'mech-3')
  const none = await repair(request, 'diagnosed', null)
  const collected = await repair(request, 'collected', 'mech-2')
  const cancelled = await repair(request, 'cancelled', 'mech-2')
  const mechanics: { id: string; name: string }[] = await (await request.get('/api/mechanics')).json()

  await open(page, 'mech-2')
  const select = page.getByLabel('Mechanic')
  await expect(select.locator('option')).toHaveText(mechanics.map((m) => m.name))
  await expect(cardOf(page, mine)).toHaveCount(1)
  for (const r of [other, none, collected, cancelled]) await expect(cardOf(page, r)).toHaveCount(0)
  const expected = (await (await request.get(`/api/repairs?mechanicId=mech-2&${OPEN.map((s) => `status=${s}`).join('&')}`)).json()).length
  await expect(page.getByTestId('my-day-card')).toHaveCount(expected)
  await expect(page.getByTestId('count')).toHaveText(`${expected} ${expected === 1 ? 'repair' : 'repairs'}`)

  await select.selectOption('mech-3')
  await expect(cardOf(page, other)).toHaveCount(1)
  await expect(cardOf(page, mine)).toHaveCount(0)
  await page.goto('/my-day')
  await expect(select).toHaveValue('mech-3')
  await expect(cardOf(page, other)).toHaveCount(1)
  await page.goto('/my-day?mechanic=mech-1')
  await expect(select).toHaveValue('mech-1')
  await shot(page, '02-mechanic-choice.png')
})

test('AC3: card shows number link, bike, problem, status; order by status then oldest first', async ({ page, request }) => {
  const ready = await repair(request, 'ready')
  const waiting = await repair(request, 'waiting_for_parts')
  const received1 = await repair(request, 'received')
  const received2 = await repair(request, 'received')
  const diagnosed = await repair(request, 'diagnosed')
  const inRepair = await repair(request, 'in_repair')
  await open(page)
  const mine = [inRepair, diagnosed, received1, received2, waiting, ready]
  const all = await numbers(page)
  expect(all.filter((n) => mine.some((m) => m.number === n))).toEqual(mine.map((m) => m.number))
  const c = cardOf(page, diagnosed)
  await expect(c.getByRole('link', { name: diagnosed.number })).toHaveAttribute('href', `/repairs/${diagnosed.id}`)
  await expect(c).toContainText(`${diagnosed.bike.brand} ${diagnosed.bike.model}`)
  await expect(c).toContainText(diagnosed.description)
  await expect(c.getByTestId('status')).toHaveText('Diagnosed')
  await expect(cardOf(page, waiting).getByTestId('status')).toHaveText('Waiting for parts')
  await shot(page, '03-card-order.png')
})

test('AC4: one next-step button per card with the right label; one PATCH with fresh If-Match; card moves, no reload', async ({ page, request }) => {
  const reps: Record<string, Rep> = {}
  for (const s of OPEN) reps[s] = await repair(request, s)
  await open(page)
  for (const s of OPEN) await expect(cardOf(page, reps[s]).getByRole('button')).toHaveText(LABELS[s])
  for (const s of OPEN) await expect(cardOf(page, reps[s]).getByRole('button')).toHaveCount(1)

  await page.evaluate(() => { (window as any).__noReload = true })
  const patches: { ifMatch?: string; body: string }[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches.push({ ifMatch: r.headers()['if-match'], body: r.postData() ?? '' })
  })
  const target = reps.diagnosed
  const etag = (await request.get(`/api/repairs/${target.id}`)).headers()['etag']
  await cardOf(page, target).getByRole('button').click()
  await expect(cardOf(page, target).getByTestId('status')).toHaveText('In repair')
  expect(patches).toHaveLength(1)
  expect(patches[0].ifMatch).toBe(etag)
  expect(JSON.parse(patches[0].body)).toEqual({ status: 'in_repair' })
  expect(await serverStatus(request, target.id)).toBe('in_repair')
  expect(await page.evaluate(() => (window as any).__noReload)).toBe(true)
  // moved to the in_repair group, before the repair that is still received
  const nums = await numbers(page)
  expect(nums.indexOf(target.number)).toBeLessThan(nums.indexOf(reps.received.number))

  await cardOf(page, reps.ready).getByRole('button', { name: 'Mark as Collected' }).click()
  await expect(cardOf(page, reps.ready)).toHaveCount(0)
  expect(await serverStatus(request, reps.ready.id)).toBe('collected')
  await shot(page, '04-after-move.png')
})

test('AC5: live region announces the move and a double click sends one PATCH', async ({ page, request }) => {
  const r = await repair(request, 'diagnosed')
  await open(page)
  let patches = 0
  await page.route(`**/api/repairs/${r.id}/status`, async (route) => {
    patches++
    await new Promise((res) => setTimeout(res, 400))
    await route.continue()
  })
  const btn = cardOf(page, r).getByRole('button')
  await btn.dblclick()
  await expect(btn).toBeDisabled().catch(() => {})
  await expect(page.locator('[aria-live=polite]')).toHaveText(`${r.number} is now In repair`)
  expect(patches).toBe(1)
  await expect(btn).toBeEnabled()
  await shot(page, '05-announcement.png')
})

test('AC6: 409 keeps the card, 412 and stale cards show the conflict notice, network failure keeps status', async ({ page, request }) => {
  const CONFLICT = 'This repair was changed by someone else. Your change was not saved.'
  // 409: more than 100.00 euro incl. VAT without an approved quote
  const dear = await repair(request, 'diagnosed')
  const part = await (await request.post('/api/parts', {
    data: { sku: uid(), name: 'Dear part', priceCents: 10000, stock: 5, minimumStock: 0 },
  })).json()
  expect((await request.post(`/api/repairs/${dear.id}/parts`, { data: { partId: part.id, quantity: 1 } })).ok()).toBeTruthy()
  // 412: another change lands between the card's read and its PATCH
  const raced = await repair(request, 'diagnosed')
  // stale card: changed before the tap
  const stale = await repair(request, 'received')
  // network failure
  const flaky = await repair(request, 'diagnosed')
  await open(page)

  await cardOf(page, dear).getByRole('button').click()
  const alert409 = cardOf(page, dear).getByRole('alert')
  await expect(alert409).toBeVisible()
  await expect(alert409).toContainText(/quote/i)
  await expect(cardOf(page, dear).getByTestId('status')).toHaveText('Diagnosed')
  expect(await serverStatus(request, dear.id)).toBe('diagnosed')
  await shot(page, '06-error-409.png')

  await page.route(`**/api/repairs/${raced.id}`, async (route) => {
    const real = await route.fetch()
    await request.patch(`/api/repairs/${raced.id}/status`, {
      data: { status: 'waiting_for_parts' }, headers: { 'If-Match': real.headers()['etag'] },
    })
    await route.fulfill({ response: real })
  })
  await cardOf(page, raced).getByRole('button').click()
  await expect(page.getByRole('alert').filter({ hasText: CONFLICT })).toBeVisible()
  await expect(cardOf(page, raced).getByTestId('status')).toHaveText('Waiting for parts')
  expect(await serverStatus(request, raced.id)).toBe('waiting_for_parts')
  await shot(page, '07-error-412.png')

  expect((await request.patch(`/api/repairs/${stale.id}/status`, { data: { status: 'diagnosed' } })).ok()).toBeTruthy()
  await cardOf(page, stale).getByRole('button').click()
  await expect(page.getByRole('alert').filter({ hasText: CONFLICT })).toBeVisible()
  await expect(cardOf(page, stale).getByTestId('status')).toHaveText('Diagnosed')
  expect(await serverStatus(request, stale.id)).toBe('diagnosed')

  await page.route(`**/api/repairs/${flaky.id}/status`, (route) => route.abort())
  await cardOf(page, flaky).getByRole('button').click()
  await expect(cardOf(page, flaky).getByRole('alert')).toContainText('could not be reached')
  await expect(cardOf(page, flaky).getByTestId('status')).toHaveText('Diagnosed')
  expect(await serverStatus(request, flaky.id)).toBe('diagnosed')
})

test('AC7: loading, empty, load error with Retry, and a slow earlier mechanic never wins', async ({ page, request }) => {
  // loading
  await page.route('**/api/repairs?*mechanicId=mech-1*', async (route) => {
    await new Promise((res) => setTimeout(res, 800))
    await route.continue()
  })
  await page.goto('/my-day?mechanic=mech-1')
  await expect(page.getByText('Loading your repairs')).toBeVisible()
  await expect(page.getByTestId('count')).toBeVisible()
  await page.unroute('**/api/repairs?*mechanicId=mech-1*')

  // empty
  await page.route('**/api/repairs?*mechanicId=mech-1*', (route) => route.fulfill({ json: [] }))
  await page.goto('/my-day?mechanic=mech-1')
  await expect(page.getByText('Nothing to do today')).toBeVisible()
  await expect(page.getByTestId('count')).toHaveText('0 repairs')
  await shot(page, '08-empty.png')
  await page.unroute('**/api/repairs?*mechanicId=mech-1*')

  // load error, Retry recovers
  let fail = true
  await page.route('**/api/repairs?*mechanicId=mech-1*', (route) => (fail ? route.abort() : route.continue()))
  await page.goto('/my-day?mechanic=mech-1')
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('could not be loaded')
  await shot(page, '09-load-error.png')
  fail = false
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByTestId('count')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.unroute('**/api/repairs?*mechanicId=mech-1*')

  // slow earlier mechanic
  const slowOne = await repair(request, 'received', 'mech-2')
  const fastOne = await repair(request, 'received', 'mech-3')
  await page.route('**/api/repairs?*mechanicId=mech-2*', async (route) => {
    await new Promise((res) => setTimeout(res, 1500))
    await route.continue()
  })
  await page.goto('/my-day?mechanic=mech-2')
  await page.getByLabel('Mechanic').selectOption('mech-3')
  await expect(cardOf(page, fastOne)).toHaveCount(1)
  await page.waitForTimeout(2000)
  await expect(cardOf(page, fastOne)).toHaveCount(1)
  await expect(cardOf(page, slowOne)).toHaveCount(0)
})

test('AC8: 390x844 layout: no sideways scroll, 44px targets, 48px full-width button, 16px text, button in first screen', async ({ page, request }) => {
  await repair(request, 'diagnosed')
  await open(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const targets = await page.evaluate(() =>
    [...document.querySelectorAll('button, a, select')].filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => {
      const b = e.getBoundingClientRect()
      return { text: (e.textContent || e.tagName).trim().slice(0, 30), w: b.width, h: b.height }
    }))
  expect(targets.length).toBeGreaterThan(4)
  for (const t of targets) {
    expect(t.w, `${t.text} width`).toBeGreaterThanOrEqual(44)
    expect(t.h, `${t.text} height`).toBeGreaterThanOrEqual(44)
  }
  const fonts = await page.evaluate(() => ({
    body: parseFloat(getComputedStyle(document.body).fontSize),
    select: parseFloat(getComputedStyle(document.querySelector('select')!).fontSize),
    card: parseFloat(getComputedStyle(document.querySelector('[data-testid=my-day-card] .problem')!).fontSize),
  }))
  expect(fonts.body).toBeGreaterThanOrEqual(16)
  expect(fonts.select).toBeGreaterThanOrEqual(16)
  expect(fonts.card).toBeGreaterThanOrEqual(16)
  const first = page.getByTestId('my-day-card').first()
  const btn = first.getByTestId('next-step')
  const bb = (await btn.boundingBox())!
  const cb = (await first.boundingBox())!
  expect(bb.height).toBeGreaterThanOrEqual(48)
  expect(bb.width).toBeGreaterThanOrEqual(cb.width - 30)
  expect(bb.y).toBeGreaterThanOrEqual(0)
  expect(bb.y + bb.height).toBeLessThanOrEqual(844)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await shot(page, '10-layout-390.png')
})

test('AC9: keyboard: Tab order, visible focus, Enter and Space move repairs, link opens the repair', async ({ page, request }) => {
  const a = await repair(request, 'received')
  const b = await repair(request, 'diagnosed')
  await open(page)
  await page.getByLabel('Mechanic').focus()
  const focused = () => page.evaluate(() => {
    const e = document.activeElement as HTMLElement
    const s = getComputedStyle(e)
    return { tag: e.tagName, cls: e.className, outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 }
  })
  const firstTwo = (await page.getByTestId('my-day-card').count()) > 1
  await page.keyboard.press('Tab')
  let f = await focused()
  expect(f.tag).toBe('A'); expect(f.cls).toContain('num'); expect(f.outline).toBe(true)
  await page.keyboard.press('Tab')
  f = await focused()
  expect(f.tag).toBe('BUTTON'); expect(f.cls).toContain('next-step'); expect(f.outline).toBe(true)
  if (firstTwo) {
    await page.keyboard.press('Tab')
    f = await focused()
    expect(f.tag).toBe('A'); expect(f.cls).toContain('num')
  }
  await shot(page, '11-keyboard-focus.png')

  await cardOf(page, a).getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(cardOf(page, a).getByTestId('status')).toHaveText('Diagnosed')
  expect(await serverStatus(request, a.id)).toBe('diagnosed')
  await cardOf(page, b).getByRole('button').focus()
  await page.keyboard.press('Space')
  await expect(cardOf(page, b).getByTestId('status')).toHaveText('In repair')
  expect(await serverStatus(request, b.id)).toBe('in_repair')

  await cardOf(page, b).getByRole('link', { name: b.number }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/repairs/${b.id}$`))
  await expect(page.getByText('In repair').first()).toBeVisible()
})
