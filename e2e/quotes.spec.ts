import { test, expect } from './repair-request'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name), fullPage: true })
}

let counter = 0
const unique = () => `E2E-Q-${Date.now()}-${process.pid}-${++counter}`

const OWNER = { name: 'Quentin Quotetest', phone: '0698765432', email: 'quentin.quotetest@example.com' }

async function makeRepair(request: APIRequestContext, description = 'Rear wheel wobbles') {
  const c = await (await request.post('/api/customers', { data: OWNER })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Gazelle', model: 'Quoteline', frameNumber: unique(), type: 'city' },
  })).json()
  return (await (await request.post('/api/repairs', { data: { bikeId: b.id, description } })).json()) as { id: string; number: string }
}

async function makePart(request: APIRequestContext, priceCents: number, stock = 50) {
  const sku = unique()
  return (await (await request.post('/api/parts', {
    data: { sku, name: `Rim ${sku}`, priceCents, stock, minimumStock: 0 },
  })).json()) as { id: string; name: string }
}

const addPart = (request: APIRequestContext, repairId: string, partId: string, quantity = 1) =>
  request.post(`/api/repairs/${repairId}/parts`, { data: { partId, quantity } })
const setLabour = (request: APIRequestContext, repairId: string, minutes: number) =>
  request.put(`/api/repairs/${repairId}/labour`, { data: { minutes } })
const setStatus = (request: APIRequestContext, id: string, status: string) =>
  request.patch(`/api/repairs/${id}/status`, { data: { status } })
const getRepair = async (request: APIRequestContext, id: string) => (await request.get(`/api/repairs/${id}`)).json()
const makeQuote = async (request: APIRequestContext, id: string) =>
  (await (await request.post(`/api/repairs/${id}/quote`)).json()) as { code: string; path: string }

/** Opens the customer link in a fresh browser context: no cookies, no storage, nothing from the workshop session. */
async function customerPage(browser: Browser, baseURL: string | undefined, code: string) {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.goto(`/quote/${code}`)
  return { context, page }
}

/** A repair above 100 euro incl. VAT (part of 100.00 = 121.00 with VAT), diagnosed. */
async function expensiveRepair(request: APIRequestContext) {
  const repair = await makeRepair(request)
  const part = await makePart(request, 10000)
  await addPart(request, repair.id, part.id)
  await setStatus(request, repair.id, 'diagnosed')
  return { repair, part }
}

test('a quote is created from the repair page with parts, labour, 21% VAT and total in euros (AC1)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  const part = await makePart(request, 5000)
  await addPart(request, repair.id, part.id)
  await setLabour(request, repair.id, 30)
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByText('No quote yet')).toBeVisible()
  await page.getByTestId('create-quote').click()
  // parts 50.00 + labour 30.00 = 80.00, VAT 21% = 16.80, total 96.80
  await expect(page.getByTestId('quote-status')).toContainText('pending')
  await expect(page.getByTestId('quote-subtotal')).toHaveText('€80.00')
  await expect(page.getByTestId('quote-vat')).toHaveText('€16.80')
  await expect(page.getByTestId('quote-total')).toHaveText('€96.80')
  const link = page.getByTestId('quote-link')
  await expect(link).toBeVisible()

  const href = (await link.getAttribute('href'))!
  const code = href.replace('/quote/', '')
  expect(code.length).toBeGreaterThanOrEqual(43)
  const q = await (await request.get(`/api/repairs/${repair.id}/quote`)).json()
  expect(q).toMatchObject({ partsCents: 5000, labourCents: 3000, subtotalCents: 8000, vatCents: 1680, totalCents: 9680 })
  expect(Number.isInteger(q.vatCents) && Number.isInteger(q.totalCents)).toBe(true)

  const customer = await customerPage(page.context().browser()!, test.info().project.use.baseURL, code)
  await expect(customer.page.getByTestId('quote-line')).toContainText(part.name)
  await expect(customer.page.getByTestId('quote-labour')).toHaveText('€30.00')
  await expect(customer.page.getByTestId('quote-vat')).toHaveText('€16.80')
  await expect(customer.page.getByTestId('quote-total')).toHaveText('€96.80')
  await customer.context.close()
  await shot(page, '01-create-quote.png')
})

test('the customer approves the quote through the link without signing in (AC2)', async ({ page, request, browser, baseURL }) => {
  const { repair } = await expensiveRepair(request)
  const { code } = await makeQuote(request, repair.id)
  expect(code.length).toBeGreaterThanOrEqual(43)
  expect(code).toMatch(/^[A-Za-z0-9_-]+$/)
  const other = await makeQuote(request, (await expensiveRepair(request)).repair.id)
  expect(other.code).not.toBe(code)

  const customer = await customerPage(browser, baseURL, code)
  await expect(customer.page.getByRole('heading', { name: `Quote for repair ${repair.number}` })).toBeVisible()
  await expect(customer.page.getByRole('navigation')).toHaveCount(0)
  await customer.page.getByTestId('quote-remark').fill('Please be quick')
  await customer.page.getByTestId('approve-quote').click()
  await expect(customer.page.getByTestId('quote-outcome')).toContainText('Approved')
  await expect(customer.page.getByTestId('quote-remark-shown')).toContainText('Please be quick')
  await expect(customer.page.getByTestId('approve-quote')).toHaveCount(0)
  await shot(customer.page, '02-customer-approved.png')
  await customer.page.reload()
  await expect(customer.page.getByTestId('quote-outcome')).toContainText('Approved')
  await customer.context.close()

  // the workshop sees the answer
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByTestId('quote-status')).toContainText('approved')
  await expect(page.getByTestId('quote-remark-shown')).toHaveText('Please be quick')
})

test('the customer can decline without a remark and a decision cannot be changed (AC2)', async ({ request, browser, baseURL }) => {
  const { repair } = await expensiveRepair(request)
  const { code } = await makeQuote(request, repair.id)
  const customer = await customerPage(browser, baseURL, code)
  await customer.page.getByTestId('decline-quote').click()
  await expect(customer.page.getByTestId('quote-outcome')).toContainText('Declined')
  await customer.context.close()

  for (const decision of ['approve', 'decline']) {
    const res = await request.post(`/api/quotes/${code}/decision`, { data: { decision, remark: 'changed my mind' } })
    expect(res.status()).toBe(409)
  }
  const pub = await (await request.get(`/api/quotes/${code}`)).json()
  expect(pub.status).toBe('declined')
  expect(pub.remark).toBe('')
  expect((await request.post(`/api/quotes/${code}/decision`, { data: { decision: 'maybe' } })).status()).toBe(400)
})

test('the link shows only that quote: no contact details, no other repairs, unknown codes are not found (AC3)', async ({ request, browser, baseURL }) => {
  const repair = await makeRepair(request, 'Squeaking bottom bracket')
  const part = await makePart(request, 2500)
  await addPart(request, repair.id, part.id)
  const { code } = await makeQuote(request, repair.id)
  // another repair of the same customer and bike owner family, with a recognisable description
  const other = await makeRepair(request, 'Totally different job ZZZ-OTHER-REPAIR')

  const raw = await (await request.get(`/api/quotes/${code}`)).text()
  const customer = await customerPage(browser, baseURL, code)
  await expect(customer.page.getByTestId('quote-total')).toHaveText('€30.25')
  const text = await customer.page.locator('body').innerText()
  const html = await customer.page.content()
  for (const secret of [OWNER.name, OWNER.phone, OWNER.email, 'ZZZ-OTHER-REPAIR', other.number, other.id, repair.id]) {
    expect(raw, `API JSON leaks ${secret}`).not.toContain(secret)
    expect(text, `page leaks ${secret}`).not.toContain(secret)
    expect(html, `page source leaks ${secret}`).not.toContain(secret)
  }
  expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
    'bike', 'current', 'description', 'labourCents', 'labourMinutes', 'lines', 'number', 'open', 'partsCents',
    'remark', 'status', 'subtotalCents', 'totalCents', 'vatCents',
  ])
  await shot(customer.page, '03-public-quote.png')

  const wrong = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A')
  expect((await request.get(`/api/quotes/${wrong}`)).status()).toBe(404)
  await customer.page.goto(`/quote/${wrong}`)
  await expect(customer.page.getByRole('heading', { name: 'Quote not found' })).toBeVisible()
  expect(await customer.page.locator('body').innerText()).not.toContain(OWNER.name)
  await customer.context.close()
})

test('a repair above 100 euro incl. VAT needs an approved quote before in_repair (AC4)', async ({ page, request, browser, baseURL }) => {
  const { repair } = await expensiveRepair(request)
  await page.goto(`/repairs/${repair.id}`)
  await page.getByRole('button', { name: 'Mark as In repair' }).click()
  await expect(page.getByTestId('actions').locator('xpath=preceding-sibling::p[@role="alert"]')).toContainText('quote approval required')
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  await shot(page, '04-in-repair-refused.png')

  // the API refuses too, with the field
  const res = await setStatus(request, repair.id, 'in_repair')
  expect(res.status()).toBe(409)
  expect(await res.json()).toMatchObject({ field: 'status' })
  // a pending quote does not count
  const { code } = await makeQuote(request, repair.id)
  expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(409)

  const customer = await customerPage(browser, baseURL, code)
  await customer.page.getByTestId('approve-quote').click()
  await expect(customer.page.getByTestId('quote-outcome')).toContainText('Approved')
  await customer.context.close()

  await page.reload()
  await page.getByRole('button', { name: 'Mark as In repair' }).click()
  await expect(page.getByTestId('status')).toContainText('In repair')
})

test('totals up to 100 euro incl. VAT need no quote, totals above it do (AC4)', async ({ request }) => {
  // part prices in cents: 8264 -> 99.99 incl. VAT, 8265 -> 100.01 incl. VAT (exactly 100.00 cannot be reached with whole cents)
  for (const [price, total, expected] of [[8264, 9999, 200], [8265, 10001, 409], [100, 121, 200]] as const) {
    const repair = await makeRepair(request)
    await addPart(request, repair.id, (await makePart(request, price)).id)
    await setStatus(request, repair.id, 'diagnosed')
    const quote = await makeQuote(request, repair.id)
    const q = await (await request.get(`/api/quotes/${quote.code}`)).json()
    expect(q.totalCents).toBe(total)
    // no quote was approved; the pending quote must not matter for the cheap ones
    const res = await setStatus(request, repair.id, 'in_repair')
    expect(res.status(), `price ${price}`).toBe(expected)
  }
  // labour counts too: 90 minutes = 90.00, 108.90 incl. VAT
  const repair = await makeRepair(request)
  await setLabour(request, repair.id, 90)
  await setStatus(request, repair.id, 'diagnosed')
  expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(409)
  await setLabour(request, repair.id, 75)
  expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(200)
})

test('a repair without parts can go to in_repair on the page without a quote (AC4)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  await setStatus(request, repair.id, 'diagnosed')
  await page.goto(`/repairs/${repair.id}`)
  await page.getByRole('button', { name: 'Mark as In repair' }).click()
  await expect(page.getByTestId('status')).toContainText('In repair')
})

test('a declined quote does not count as approval (AC5)', async ({ request }) => {
  const { repair } = await expensiveRepair(request)
  const { code } = await makeQuote(request, repair.id)
  expect((await request.post(`/api/quotes/${code}/decision`, { data: { decision: 'decline', remark: 'too expensive' } })).status()).toBe(200)
  expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(409)
  expect((await getRepair(request, repair.id)).status).toBe('diagnosed')
})

test('an approval is no longer valid after any change to parts or labour (AC5)', async ({ page, request, browser, baseURL }) => {
  const changes: Record<string, (r: { id: string }, extra: { id: string }) => Promise<unknown>> = {
    'quantity': async (r) => request.patch(`/api/repairs/${r.id}/parts/${(await getRepair(request, r.id)).parts[0].id}`, { data: { quantity: 2 } }),
    'new part': (r, extra) => addPart(request, r.id, extra.id),
    'labour': (r) => setLabour(request, r.id, 15),
    'removed part': async (r) => request.delete(`/api/repairs/${r.id}/parts/${(await getRepair(request, r.id)).parts[0].id}`),
  }
  for (const [name, change] of Object.entries(changes)) {
    const { repair } = await expensiveRepair(request)
    // keep the repair above the limit after a removal by adding a second expensive part first
    const extra = await makePart(request, 10000)
    if (name === 'removed part') await addPart(request, repair.id, extra.id)
    const { code } = await makeQuote(request, repair.id)
    expect((await request.post(`/api/quotes/${code}/decision`, { data: { decision: 'approve', remark: '' } })).status()).toBe(200)
    expect((await getRepair(request, repair.id)).quote.valid).toBe(true)
    await change(repair, extra)
    const after = await getRepair(request, repair.id)
    expect(after.quote.valid, name).toBe(false)
    expect((await setStatus(request, repair.id, 'in_repair')).status(), name).toBe(409)
    if (name === 'quantity') {
      await page.goto(`/repairs/${repair.id}`)
      await expect(page.getByTestId('quote-status')).toContainText('outdated')
      await page.getByRole('button', { name: 'Mark as In repair' }).click()
      await expect(page.getByRole('alert').first()).toContainText('quote approval required')
      await expect(page.getByTestId('status')).toContainText('Diagnosed')
      await shot(page, '05-approval-outdated.png')
      const customer = await customerPage(browser, baseURL, code)
      await expect(customer.page.getByTestId('quote-outdated')).toBeVisible()
      await expect(customer.page.getByTestId('approve-quote')).toHaveCount(0)
      await customer.context.close()
      // a new quote that is approved makes it count again
      const fresh = await makeQuote(request, repair.id)
      await request.post(`/api/quotes/${fresh.code}/decision`, { data: { decision: 'approve' } })
      expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(200)
    }
  }
})

test('a repair already in_repair stays there when its total later exceeds 100 euro (AC6)', async ({ page, request }) => {
  const repair = await makeRepair(request)
  await setStatus(request, repair.id, 'diagnosed')
  expect((await setStatus(request, repair.id, 'in_repair')).status()).toBe(200)
  await addPart(request, repair.id, (await makePart(request, 50000)).id)
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByTestId('running-total')).toHaveText('€500.00')
  await expect(page.getByTestId('status')).toContainText('In repair')
  expect((await getRepair(request, repair.id)).status).toBe('in_repair')
  expect((await setStatus(request, repair.id, 'ready')).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('status')).toContainText('Ready')
  await shot(page, '06-stays-in-repair.png')
})
