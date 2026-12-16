import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

// The check-in tests run against their own API and web server (see playwright.config.ts),
// so the records they create never show up in the shared server used by the other specs.
const API = 'http://localhost:3002/api'

const shotDir = () => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  return d
}
async function shot(page: Page, name: string) {
  const file = path.join(shotDir(), name)
  await page.screenshot({ path: file, fullPage: true })
  expect(fs.statSync(file).size).toBeGreaterThan(0)
}

let seq = 0
const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`

async function mkCustomer(request: APIRequestContext, tag = uid()) {
  const phone = `+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`
  const res = await request.post(`${API}/customers`, { data: { name: `Test ${tag}`, phone, email: `${tag}@e2e.example.com` } })
  expect(res.status()).toBe(201)
  return (await res.json()) as { id: string; name: string; phone: string; email: string }
}
async function mkBike(request: APIRequestContext, customerId: string, tag = uid()) {
  const res = await request.post(`${API}/bikes`, {
    data: { customerId, brand: 'Acme' + tag, model: 'Mdl' + tag, frameNumber: 'E2E-' + tag, type: 'city' },
  })
  expect(res.status()).toBe(201)
  return (await res.json()) as { id: string; brand: string; model: string; frameNumber: string }
}
async function repairsOf(request: APIRequestContext, bikeId: string) {
  return (await (await request.get(`${API}/repairs?bikeId=${bikeId}`)).json()) as { id: string; number: string; status: string; mechanicId: string; urgent: boolean }[]
}
async function bikesFor(request: APIRequestContext, q: string) {
  return (await (await request.get(`${API}/bikes?q=${encodeURIComponent(q)}&pageSize=100`)).json()) as {
    total: number; items: { id: string; customerId: string; frameNumber: string }[]
  }
}
async function customersWith(request: APIRequestContext, email: string) {
  const all = (await (await request.get(`${API}/customers`)).json()) as { id: string; email: string }[]
  return all.filter((c) => c.email === email)
}
async function pickCustomer(page: Page, query: string) {
  await page.getByLabel('Find customer').fill(query)
  await page.getByRole('list', { name: 'Matching customers' }).getByRole('button').first().click()
}

test.afterEach(async ({ page }, info) => {
  if (info.status !== 'passed') return
  const slug = info.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  await shot(page, `checkin-${slug}.png`)
})

test('AC1 check-in page is reachable from the Workshop page and by direct URL', async ({ page }) => {
  await page.goto('/workshop')
  await page.getByRole('link', { name: 'Check in a bike' }).click()
  await expect(page).toHaveURL(/\/workshop\/check-in$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Check in a bike' })).toBeVisible()
  await page.goto('/workshop/check-in')
  await expect(page.getByRole('heading', { level: 1, name: 'Check in a bike' })).toBeVisible()
  await shot(page, '01-checkin-form.png')
})

test('AC2 existing customer found by name, phone or email with an existing bike', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const b = await mkBike(request, c.id)
  await page.goto('/workshop/check-in')
  // by email
  await pickCustomer(page, c.email)
  await expect(page.getByTestId('selected-customer')).toContainText(c.name)
  await page.getByLabel(new RegExp(b.frameNumber)).check()
  await page.getByLabel('Description').fill('Squeaky chain')
  await page.getByRole('button', { name: 'Check in' }).click()
  const status = page.getByRole('status')
  await expect(status).toHaveText(/Repair R-\d{4} registered/)
  await shot(page, '02-checkin-confirmation.png')
  const repairs = await repairsOf(request, b.id)
  expect(repairs).toHaveLength(1)
  expect(repairs[0].status).toBe('received')
  await expect(status).toContainText(repairs[0].number)
  // by name and by phone also find the customer
  await page.getByRole('button', { name: 'Check in another bike' }).click()
  await page.getByLabel('Find customer').fill(c.name.toUpperCase())
  await expect(page.getByRole('list', { name: 'Matching customers' })).toContainText(c.name)
  await page.getByLabel('Find customer').fill(c.phone)
  await expect(page.getByRole('list', { name: 'Matching customers' })).toContainText(c.name)
})

test('AC3 new customer and new bike are created exactly once in one submit', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(`+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('Brand' + tag)
  await page.getByLabel('Model').fill('Model' + tag)
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('road')
  await page.getByLabel('Description').fill('Full service')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  const custs = await customersWith(request, email)
  expect(custs).toHaveLength(1)
  const bikes = await bikesFor(request, 'E2E-' + tag)
  expect(bikes.total).toBe(1)
  expect(bikes.items[0].customerId).toBe(custs[0].id)
  expect(await repairsOf(request, bikes.items[0].id)).toHaveLength(1)
})

test('AC4 existing customer with a new bike', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const old = await mkBike(request, c.id)
  const tag = uid()
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.name)
  await page.getByRole('button', { name: 'New bike' }).click()
  await page.getByLabel('Brand').fill('Brand' + tag)
  await page.getByLabel('Model').fill('Model' + tag)
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('cargo')
  await page.getByLabel('Description').fill('Flat tyre')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  const bikes = await bikesFor(request, 'E2E-' + tag)
  expect(bikes.total).toBe(1)
  expect(bikes.items[0].customerId).toBe(c.id)
  expect(bikes.items[0].id).not.toBe(old.id)
  expect(await repairsOf(request, bikes.items[0].id)).toHaveLength(1)
})

test('AC5 duplicate customer warns, offers the existing one and needs confirmation', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const tag = uid()
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Dupe ' + tag)
  await page.getByLabel('Phone').fill(c.phone.replace(/ /g, ''))
  const warning = page.getByRole('alert').filter({ hasText: 'A customer with this phone or email already exists' })
  await expect(warning).toBeVisible()
  await shot(page, '05-duplicate-customer.png')
  // email match too (case-insensitive)
  await page.getByLabel('Phone').fill('000')
  await expect(warning).toBeHidden()
  await page.getByLabel('Email (optional)').fill(c.email.toUpperCase())
  await expect(warning).toBeVisible()
  // without confirmation the submit is blocked
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(await customersWith(request, c.email)).toHaveLength(1)
  // use existing
  await page.getByRole('button', { name: 'Use existing customer' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText(c.name)
  expect(await customersWith(request, c.email)).toHaveLength(1)
})

test('AC5 creating a duplicate customer anyway works after explicit confirmation', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const tag = uid()
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Twin ' + tag)
  await page.getByLabel('Phone').fill(c.phone)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByLabel('Create anyway').check()
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  const all = (await (await request.get(`${API}/customers`)).json()) as { phone: string }[]
  expect(all.filter((x) => x.phone === c.phone)).toHaveLength(2)
})

test('AC6 a frame number in use never creates a second bike and the existing bike can be picked', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const tag = uid()
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.name)
  // seeded bike FR-01001 belongs to Anna Kowalski, not to this customer
  await expect(page.getByRole('button', { name: 'New bike' })).toHaveCount(0)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill('FR-01001')
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('Frame number already in use')).toBeVisible()
  await expect(page.getByLabel('Frame number')).toBeFocused()
  await shot(page, '06-frame-in-use.png')
  expect((await bikesFor(request, 'FR-01001')).total).toBe(1)
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-bike')).toContainText('FR-01001')
  await expect(page.getByTestId('selected-customer')).toContainText('Anna Kowalski')
  expect((await bikesFor(request, 'FR-01001')).total).toBe(1)
})

test('AC6 a new customer with a frame number in use is stopped before the customer is created', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(`+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill('FR-01001')
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('Frame number already in use')).toBeVisible()
  await expect(page.getByLabel('Frame number')).toBeFocused()
  expect(await customersWith(request, email)).toHaveLength(0)
  expect((await bikesFor(request, 'FR-01001')).total).toBe(1)
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText('Anna Kowalski')
  expect(await customersWith(request, email)).toHaveLength(0)
})

test('AC6 a frame number taken after the page loaded leaves no orphan customer behind', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  const phone = `+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`
  const owner = await mkCustomer(request)
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  // another counter registers the frame number after this page has loaded its bikes
  const frame = 'RACE-' + tag
  const other = await request.post(`${API}/bikes`, {
    data: { customerId: owner.id, brand: 'X', model: 'Y', frameNumber: frame, type: 'city' },
  })
  expect(other.status()).toBe(201)
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(phone)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill(frame)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('Frame number already in use')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this bike' })).toBeVisible()
  expect(await customersWith(request, email)).toHaveLength(0)
  expect((await bikesFor(request, frame)).total).toBe(1)
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText(owner.name)
  expect(await customersWith(request, email)).toHaveLength(0)
  // the same phone is not reported as a duplicate of an orphan
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Phone').fill(phone)
  await expect(page.getByText('A customer with this phone or email already exists')).toHaveCount(0)
})

async function fillNewCustomerAndBike(page: Page, tag: string, email: string, phone: string, frame: string) {
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(phone)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill(frame)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
}

test('AC6 a failed bike request followed by a taken frame number still removes the new customer', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  const phone = `+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`
  const owner = await mkCustomer(request)
  const frame = 'RETRY-' + tag
  await page.goto('/workshop/check-in')
  let failBike = true
  await page.route('**/api/bikes', async (route) => {
    if (route.request().method() === 'POST' && failBike) return route.abort()
    return route.continue()
  })
  await fillNewCustomerAndBike(page, tag, email, phone, frame)
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(await customersWith(request, email)).toHaveLength(1)
  failBike = false
  const other = await request.post(`${API}/bikes`, {
    data: { customerId: owner.id, brand: 'X', model: 'Y', frameNumber: frame, type: 'city' },
  })
  expect(other.status()).toBe(201)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('Frame number already in use')).toBeVisible()
  expect(await customersWith(request, email)).toHaveLength(0)
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText(owner.name)
  expect(await customersWith(request, email)).toHaveLength(0)
})

test('AC6 when removing the new customer fails, Use this bike reports it and keeps the customer until it can be removed', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  const phone = `+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`
  const owner = await mkCustomer(request)
  const frame = 'DEL-' + tag
  await page.goto('/workshop/check-in')
  let failDelete = true
  await page.route('**/api/customers/*', async (route) => {
    if (route.request().method() === 'DELETE' && failDelete) return route.fulfill({ status: 500, json: { error: 'boom' } })
    return route.continue()
  })
  await page.getByRole('button', { name: 'New customer' }).click()
  const other = await request.post(`${API}/bikes`, {
    data: { customerId: owner.id, brand: 'X', model: 'Y', frameNumber: frame, type: 'city' },
  })
  expect(other.status()).toBe(201)
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(phone)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill(frame)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('button', { name: 'Use this bike' })).toBeVisible()
  expect(await customersWith(request, email)).toHaveLength(1)
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByText('Could not remove the customer that was just created')).toBeVisible()
  await expect(page.getByTestId('selected-customer')).toHaveCount(0)
  expect(await customersWith(request, email)).toHaveLength(1)
  failDelete = false
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText(owner.name)
  expect(await customersWith(request, email)).toHaveLength(0)
})

test('AC6 Use this bike works when the bike owner was registered after the page loaded', async ({ page, request }) => {
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  const phone = `+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`
  const frame = 'LATE-' + tag
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  // owner and bike are both registered elsewhere after the page has loaded its lists
  const owner = await mkCustomer(request)
  const other = await request.post(`${API}/bikes`, {
    data: { customerId: owner.id, brand: 'X', model: 'Y', frameNumber: frame, type: 'city' },
  })
  expect(other.status()).toBe(201)
  await page.getByLabel('Name', { exact: true }).fill('New ' + tag)
  await page.getByLabel('Phone').fill(phone)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill(frame)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('late owner')
  await page.getByRole('button', { name: 'Check in' }).click()
  await page.getByRole('button', { name: 'Use this bike' }).click()
  await expect(page.getByTestId('selected-customer')).toContainText(owner.name)
  await expect(page.getByTestId('selected-bike')).toContainText(frame)
  await page.getByLabel('Description').fill('late owner')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  await expect(page.locator('section.panel')).toContainText('Customer: ' + owner.name)
  expect(await customersWith(request, email)).toHaveLength(0)
  const bikes = await bikesFor(request, frame)
  expect(bikes.total).toBe(1)
  expect(await repairsOf(request, bikes.items[0].id)).toHaveLength(1)
})

test('AC7 open repair on the bike warns with its number and needs a tick', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const b = await mkBike(request, c.id)
  const r = await request.post(`${API}/repairs`, { data: { bikeId: b.id, description: 'first' } })
  const first = await r.json()
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.name)
  await page.getByLabel(new RegExp(b.frameNumber)).check()
  await expect(page.getByText(`This bike already has an open repair (${first.number})`)).toBeVisible()
  await page.getByLabel('Description').fill('second')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(await repairsOf(request, b.id)).toHaveLength(1)
  await page.getByLabel('Check in again anyway').check()
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  expect(await repairsOf(request, b.id)).toHaveLength(2)
})

test('AC8 double click creates one repair; a retry does not recreate customer or bike', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const b = await mkBike(request, c.id)
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.name)
  await page.getByLabel(new RegExp(b.frameNumber)).check()
  await page.getByLabel('Description').fill('Double click')
  await page.getByRole('button', { name: 'Check in' }).dblclick()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  expect(await repairsOf(request, b.id)).toHaveLength(1)

  // retry after a failed repair step
  const tag = uid()
  const email = `${tag}@e2e.example.com`
  let failed = false
  await page.route('**/api/repairs', async (route) => {
    if (route.request().method() === 'POST' && !failed) {
      failed = true
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"workshop system unavailable"}' })
    } else await route.continue()
  })
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Retry ' + tag)
  await page.getByLabel('Phone').fill(`+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`)
  await page.getByLabel('Email (optional)').fill(email)
  await page.getByLabel('Brand').fill('B' + tag)
  await page.getByLabel('Model').fill('M' + tag)
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('Retry')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('workshop system unavailable')).toBeVisible()
  expect(await customersWith(request, email)).toHaveLength(1)
  expect((await bikesFor(request, 'E2E-' + tag)).total).toBe(1)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  expect(await customersWith(request, email)).toHaveLength(1)
  const bikes = await bikesFor(request, 'E2E-' + tag)
  expect(bikes.total).toBe(1)
  expect(await repairsOf(request, bikes.items[0].id)).toHaveLength(1)
})

test('AC9 required fields and invalid email are validated, the first invalid field is focused', async ({ page }) => {
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('Select a customer or add a new one')).toBeVisible()
  await expect(page.getByLabel('Find customer')).toBeFocused()
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused()
  for (const m of ['Name is required', 'Phone is required', 'Brand is required', 'Model is required',
    'Frame number is required', 'Type is required', 'Description is required']) {
    await expect(page.getByText(m)).toBeVisible()
  }
  await page.getByLabel('Name', { exact: true }).fill('X')
  await page.getByLabel('Phone').fill('1')
  await page.getByLabel('Email (optional)').fill('not-an-email')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('Email is not a valid address')).toBeVisible()
  await expect(page.getByLabel('Email (optional)')).toBeFocused()
  await shot(page, '09-validation.png')
})

test('AC9 server field errors are shown next to the field', async ({ page }) => {
  await page.route('**/api/customers', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"phone is not acceptable","field":"phone"}' })
    } else await route.continue()
  })
  const tag = uid()
  await page.goto('/workshop/check-in')
  await page.getByRole('button', { name: 'New customer' }).click()
  await page.getByLabel('Name', { exact: true }).fill('S ' + tag)
  await page.getByLabel('Phone').fill('12345')
  await page.getByLabel('Brand').fill('B')
  await page.getByLabel('Model').fill('M')
  await page.getByLabel('Frame number').fill('E2E-' + tag)
  await page.getByLabel('Type').selectOption('city')
  await page.getByLabel('Description').fill('x')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByText('phone is not acceptable')).toBeVisible()
  await expect(page.getByLabel('Phone')).toBeFocused()
})

test('AC10 the chosen mechanic is stored on the repair', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const b = await mkBike(request, c.id)
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.name)
  await page.getByLabel(new RegExp(b.frameNumber)).check()
  await page.getByLabel('Description').fill('Gears')
  await expect(page.getByLabel('Mechanic (optional)').locator('option')).toHaveText(['Unassigned', 'Sam Visser', 'Noor Bakker', 'Joris de Vries'])
  await page.getByLabel('Mechanic (optional)').selectOption('mech-2')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  const [rep] = await repairsOf(request, b.id)
  const detail = await (await request.get(`${API}/repairs/${rep.id}`)).json()
  expect(detail.mechanicId).toBe('mech-2')
})

test('AC11 the whole flow works with the keyboard only', async ({ page, request }) => {
  const tag = uid()
  await page.goto('/workshop/check-in')
  await page.getByLabel('Find customer').focus()
  await page.keyboard.press('Tab') // New customer button
  await page.keyboard.press('Enter')
  await page.getByLabel('Name', { exact: true }).focus()
  await page.keyboard.type('Keyboard ' + tag)
  await page.keyboard.press('Tab')
  await page.keyboard.type(`+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`)
  await page.keyboard.press('Tab') // email (optional)
  await page.keyboard.press('Tab')
  await page.keyboard.type('B' + tag)
  await page.keyboard.press('Tab')
  await page.keyboard.type('M' + tag)
  await page.keyboard.press('Tab')
  await page.keyboard.type('E2E-' + tag)
  await page.keyboard.press('Tab')
  await page.keyboard.type('m') // select type "mountain"
  await page.keyboard.press('Tab')
  await page.keyboard.type('Keyboard repair')
  await page.keyboard.press('Tab') // mechanic
  await page.keyboard.press('Tab') // urgent
  await page.keyboard.press('Tab') // submit
  await expect(page.getByRole('button', { name: 'Check in' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  await expect(page.getByRole('status')).toBeFocused()
  const bikes = await bikesFor(request, 'E2E-' + tag)
  expect(bikes.total).toBe(1)
  expect(await repairsOf(request, bikes.items[0].id)).toHaveLength(1)
})

test('urgent can be set at check-in and is off by default', async ({ page, request }) => {
  const c = await mkCustomer(request)
  const urgentBike = await mkBike(request, c.id)
  const normalBike = await mkBike(request, c.id)
  await page.goto('/workshop/check-in')
  await pickCustomer(page, c.email)
  await expect(page.getByLabel('Urgent')).not.toBeChecked()
  await page.getByLabel(new RegExp(urgentBike.frameNumber)).check()
  await page.getByLabel('Description').fill('Brakes failed')
  await page.getByLabel('Urgent').check()
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  expect((await repairsOf(request, urgentBike.id))[0]).toMatchObject({ urgent: true })

  await page.getByRole('button', { name: 'Check in another bike' }).click()
  await pickCustomer(page, c.email)
  await expect(page.getByLabel('Urgent')).not.toBeChecked()
  await page.getByLabel(new RegExp(normalBike.frameNumber)).check()
  await page.getByLabel('Description').fill('Flat tyre')
  await page.getByRole('button', { name: 'Check in' }).click()
  await expect(page.getByRole('status')).toHaveText(/Repair R-\d{4} registered/)
  expect((await repairsOf(request, normalBike.id))[0]).toMatchObject({ urgent: false })
})
