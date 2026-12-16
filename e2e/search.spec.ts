import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name) })
}

let counter = 0
const token = () => `${Date.now().toString(36)}${process.pid}${++counter}`.replace(/[0-9]/g, (d) => 'abcdefghij'[+d])

// Creates data with unique names and frame numbers so the shared API is never mutated.
async function makeData(request: APIRequestContext) {
  const t = token()
  const digits = String(1000 + (counter * 7919) % 9000)
  const phone = `+31 6 ${digits} ${String(2000 + (Date.now() % 7000))}`
  const c = await (await request.post('/api/customers', {
    data: { name: `Zoe ${t}`, phone, email: `mail-${t}@shop.example` },
  })).json()
  const frame = `E2E-${t}`
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: `Brand${t}`, model: `Model${t}`, frameNumber: frame, type: 'city' },
  })).json()
  const r = await (await request.post('/api/repairs', {
    data: { bikeId: b.id, description: `Squeaky ${t} saddle` },
  })).json()
  return { t, phone, c, b, r, frame }
}

const box = (page: Page) => page.getByLabel('Search everything')
const options = (page: Page) => page.getByRole('listbox', { name: 'Search results' }).getByRole('option')

test('AC1: search box is in the header on every page and keeps working after navigating', async ({ page }) => {
  for (const url of ['/', '/customers', '/workshop', '/parts', '/repairs/r1']) {
    await page.goto(url)
    await expect(page.getByRole('navigation', { name: 'Main' }).getByLabel('Search everything')).toBeVisible()
  }
  await page.goto('/')
  await box(page).fill('anna')
  await expect(options(page).first()).toBeVisible()
  await page.getByRole('link', { name: 'Workshop' }).click()
  await expect(page).toHaveURL(/\/workshop$/)
  await box(page).fill('gazelle')
  await expect(options(page).first()).toBeVisible()
  await page.getByRole('link', { name: 'Parts' }).click()
  await box(page).fill('r-0001')
  await expect(options(page)).toHaveCount(1)
  await shot(page, 'search-01-header-every-page.png')
})

test('AC2 and AC5: grouped results with context; fewer than 2 characters send no request', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/search')) requests.push(r.url()) })
  await page.goto('/')
  await box(page).fill('a')
  await page.waitForTimeout(500)
  expect(requests).toHaveLength(0)
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await box(page).fill('')
  await page.waitForTimeout(300)
  expect(requests).toHaveLength(0)

  await box(page).fill('anna')
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible({ timeout: 1000 })
  await expect(list.getByText('Repairs', { exact: true })).toBeVisible()
  await expect(list.getByText('Bikes', { exact: true })).toBeVisible()
  await expect(list.getByText('Customers', { exact: true })).toBeVisible()
  expect(requests).toHaveLength(1)
  // a repair result answers "is my bike ready?": number, problem, status, bike and owner
  const repair = options(page).filter({ hasText: 'R-0001' })
  await expect(repair).toContainText('Replace rear tyre')
  await expect(repair).toContainText('Collected')
  await expect(repair).toContainText('Gazelle Ultimate')
  await expect(repair).toContainText('Anna Kowalski')
  await expect(options(page).filter({ hasText: 'FR-01001' }).first()).toContainText('Anna Kowalski')
  await expect(options(page).filter({ hasText: '+31 6 5550 0100' })).toContainText('Anna Kowalski')
  await shot(page, 'search-02-results-grouped.png')
})

test('AC3: customer found by name, phone in any formatting and email fragment', async ({ page, request }) => {
  const d = await makeData(request)
  await page.goto('/')
  // only customer options show the email, bikes and repairs also mention the owner's name
  const customer = () => options(page).filter({ hasText: d.c.email })
  await box(page).fill(`zoe ${d.t}`)
  await expect(customer()).toHaveCount(1)
  for (const q of ['0100', '5550 0100', '+31 6 5550 0100', '31-6-5550-0100', '(31) 6 5550']) {
    await box(page).fill(q)
    await expect(options(page).filter({ hasText: '+31 6 5550 0100' }).filter({ hasText: 'Anna Kowalski' })).toBeVisible()
  }
  const [a, b] = d.phone.split(' ').slice(-2)
  await box(page).fill(`${a}${b}`)
  await expect(customer()).toHaveCount(1)
  await box(page).fill(`${a} ${b}`)
  await expect(customer()).toHaveCount(1)
  await box(page).fill(`mail-${d.t}@shop`)
  await expect(customer()).toHaveCount(1)
  await shot(page, 'search-03-customer-by-email.png')
})

test('AC4: bike by brand, model, frame number; repair by number and problem text', async ({ page, request }) => {
  const d = await makeData(request)
  await page.goto('/')
  const bike = options(page).filter({ hasText: d.frame })
  for (const q of [`brand${d.t}`, `MODEL${d.t}`, d.frame, d.frame.toLowerCase()]) {
    await box(page).fill(q)
    await expect(bike.first()).toBeVisible()
    await expect(bike.first()).toContainText(`Brand${d.t} Model${d.t}`)
  }
  await box(page).fill('r-0001')
  await expect(options(page)).toHaveCount(1)
  await expect(options(page).first()).toContainText('R-0001')
  await box(page).fill('R-0001')
  await expect(options(page)).toHaveCount(1)
  await box(page).fill(d.r.number.toLowerCase())
  await expect(options(page).filter({ hasText: d.r.number })).toHaveCount(1)
  await box(page).fill('puncture')
  const hit = options(page).filter({ hasText: 'R-0010' })
  await expect(hit).toContainText('Fix puncture')
  await expect(hit).toContainText('Stromer ST3')
  await expect(hit).toContainText('Jonas Weber')
  await box(page).fill(`  squeaky ${d.t}  `)
  await expect(options(page).filter({ hasText: d.r.number })).toHaveCount(1)
  await shot(page, 'search-04-repair-by-problem.png')
})

test('AC6: choosing a result opens the right page and resets the box', async ({ page, request }) => {
  const d = await makeData(request)
  await page.goto('/workshop')
  // repair by click
  await box(page).fill(d.r.number)
  await options(page).filter({ hasText: d.r.number }).click()
  await expect(page).toHaveURL(new RegExp(`/repairs/${d.r.id}$`))
  await expect(page.getByRole('heading', { level: 1, name: `Repair ${d.r.number}` })).toBeVisible()
  await expect(box(page)).toHaveValue('')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await shot(page, 'search-05-repair-opened.png')
  // bike by click
  await box(page).fill(d.frame)
  await options(page).filter({ hasText: d.frame }).click()
  await expect(page).toHaveURL(`/customers?q=${encodeURIComponent(d.frame)}`)
  await expect(page.getByText(`Brand${d.t}`).first()).toBeVisible()
  await expect(box(page)).toHaveValue('')
  // customer by Enter on the highlighted option
  await box(page).fill(`zoe ${d.t}`)
  await expect(options(page)).toHaveCount(3) // repair, bike, customer
  await box(page).press('ArrowUp') // wraps to the last option: the customer
  await expect(options(page).nth(2)).toHaveAttribute('aria-selected', 'true')
  await box(page).press('Enter')
  await expect(page).toHaveURL(`/customers?q=${encodeURIComponent(d.c.name).replace(/%20/g, '+')}&customerId=${d.c.id}`)
  await expect(page.getByText(`Brand${d.t}`).first()).toBeVisible()
  await expect(box(page)).toHaveValue('')
  await expect(page.getByRole('listbox')).toHaveCount(0)
})

test('AC7: keyboard — "/" focuses, arrows move, Enter opens, Escape clears', async ({ page }) => {
  await page.goto('/parts')
  await page.keyboard.press('/')
  await expect(box(page)).toBeFocused()
  await expect(box(page)).toHaveValue('')
  await page.keyboard.type('anna')
  await expect(options(page).first()).toBeVisible()
  await expect(box(page)).toHaveValue('anna')
  const count = await options(page).count()
  expect(count).toBeGreaterThan(2)
  await box(page).press('ArrowDown')
  await expect(options(page).nth(0)).toHaveAttribute('aria-selected', 'true')
  await box(page).press('ArrowDown')
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(options(page).nth(0)).toHaveAttribute('aria-selected', 'false')
  await box(page).press('ArrowUp')
  await expect(options(page).nth(0)).toHaveAttribute('aria-selected', 'true')
  const activeId = await options(page).nth(0).getAttribute('id')
  await expect(box(page)).toHaveAttribute('aria-activedescendant', activeId!)
  await box(page).press('ArrowUp')
  await expect(options(page).nth(count - 1)).toHaveAttribute('aria-selected', 'true')
  await shot(page, 'search-06-keyboard.png')
  await box(page).press('Escape')
  await expect(box(page)).toHaveValue('')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  // "/" typed into another field is left alone
  await page.goto('/customers')
  await page.locator('input[type=search]').focus()
  await page.keyboard.type('a/b')
  await expect(page.locator('input[type=search]')).toHaveValue('a/b')
  // Enter opens the active option
  await page.keyboard.press('Escape')
  await box(page).fill('r-0010')
  await expect(options(page)).toHaveCount(1)
  await box(page).press('ArrowDown')
  await box(page).press('Enter')
  await expect(page).toHaveURL(/\/repairs\/r10$/)
})

test('AC8: a slow answer to an earlier query never replaces a later one', async ({ page }) => {
  await page.route('**/api/search?q=gazelle*', async (route) => {
    await new Promise((r) => setTimeout(r, 1200))
    await route.continue().catch(() => {})
  })
  await page.goto('/')
  await box(page).fill('gazelle')
  await page.waitForTimeout(300) // the slow request is in flight
  await box(page).fill('puncture')
  await expect(options(page).filter({ hasText: 'R-0010' })).toBeVisible()
  await page.waitForTimeout(1500) // the slow answer arrives (or was aborted)
  await expect(options(page).filter({ hasText: 'R-0010' })).toBeVisible()
  await expect(options(page).filter({ hasText: 'Gazelle' })).toHaveCount(0)
  await expect(box(page)).toHaveValue('puncture')
  await shot(page, 'search-09-latest-query-wins.png')
})

test('AC9: loading, no-results and error states; Retry recovers', async ({ page }) => {
  await page.goto('/')
  // loading
  await page.route('**/api/search?q=slowly*', async (route) => {
    await new Promise((r) => setTimeout(r, 800))
    await route.continue().catch(() => {})
  })
  await box(page).fill('slowly')
  await expect(page.getByRole('status')).toHaveText('Loading…')
  // no results
  await box(page).fill('nothingmatchesthis')
  await expect(page.getByRole('status')).toHaveText('No results for “nothingmatchesthis”')
  await shot(page, 'search-07-no-results.png')
  // error, then recovery
  let failing = true
  await page.route('**/api/search?q=anna*', (route) =>
    failing ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }) : route.continue())
  await box(page).fill('anna')
  await expect(page.getByRole('alert')).toContainText('Search failed')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  await shot(page, 'search-08-error.png')
  failing = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(options(page).first()).toBeVisible()
  await shot(page, 'search-10-retry-recovered.png')
})

test('AC10: GET /api/search contract', async ({ request }) => {
  const blank = await request.get('/api/search?q=%20%20')
  expect(blank.status()).toBe(200)
  const empty = await blank.json()
  expect(empty.customers).toEqual([])
  expect(empty.bikes).toEqual([])
  expect(empty.repairs).toEqual([])
  const res = await (await request.get('/api/search?q=anna&limit=1')).json()
  expect(res.customers).toHaveLength(1)
  expect(res.customers[0].name).toBe('Anna Kowalski')
  expect(res.bikes).toHaveLength(1)
  expect(res.bikesTotal).toBeGreaterThan(1)
  expect(res.customersTotal).toBe(1)
  const rep = (await (await request.get('/api/search?q=R-0001')).json()).repairs[0]
  expect(rep).toMatchObject({ number: 'R-0001', status: 'collected', bike: { frameNumber: 'FR-01001' }, customer: { name: 'Anna Kowalski' } })
  for (const limit of ['0', '21', 'x']) {
    const bad = await request.get(`/api/search?q=a&limit=${limit}`)
    expect(bad.status()).toBe(400)
    expect((await bad.json()).field).toBe('limit')
  }
})

test('AC6: a customer without bikes is not a dead end', async ({ page, request }) => {
  const t = token()
  const c = await (await request.post('/api/customers', {
    data: { name: `Nobike ${t}`, phone: '+31 6 5559 9999', email: `nobike-${t}@shop.example` },
  })).json()
  await page.goto('/parts')
  await box(page).fill(`nobike ${t}`)
  await options(page).filter({ hasText: c.name }).click()
  await expect(page).toHaveURL(`/customers?q=${encodeURIComponent(c.name).replace(/%20/g, '+')}&customerId=${c.id}`)
  const match = page.getByTestId('matching-customer')
  await expect(match).toHaveCount(1)
  await expect(match).toContainText(c.name)
  await expect(match).toContainText('+31 6 5559 9999')
  await shot(page, 'search-11-customer-without-bikes.png')
})

test('AC6: with overlapping names the chosen customer is the only one shown', async ({ page, request }) => {
  const t = token()
  const mk = async (name: string, frame: string) => {
    const c = await (await request.post('/api/customers', {
      data: { name, phone: '+31 6 5558 1111', email: `${frame.toLowerCase()}@shop.example` },
    })).json()
    await request.post('/api/bikes', {
      data: { customerId: c.id, brand: `Brand${frame}`, model: 'M', frameNumber: frame, type: 'city' },
    })
    return c
  }
  const a = await mk(`Olga ${t}`, `OV-A-${t}`)
  await mk(`Olga ${t}-Jones`, `OV-B-${t}`)
  await page.goto('/workshop')
  await box(page).fill(`olga ${t}`)
  await options(page).filter({ hasText: a.phone }).first().waitFor()
  await options(page).filter({ hasText: `${a.email}` }).click()
  await expect(page).toHaveURL(new RegExp(`customerId=${a.id}$`))
  const match = page.getByTestId('matching-customer')
  await expect(match).toHaveCount(1)
  await expect(match).toContainText(a.email)
  await expect(page.getByRole('cell', { name: `Brand OV-A-${t}`.replace(' ', '') })).toBeVisible()
  await expect(page.getByText(`BrandOV-B-${t}`)).toHaveCount(0)
  await expect(page.getByTestId('range')).toHaveText('1-1 of 1')
  await shot(page, 'search-12-overlapping-names.png')
})
