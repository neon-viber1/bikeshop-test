import { test, expect } from './repair-request'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { compareCatalogues } from '../web/src/i18n/keys'
import { en } from '../web/src/i18n/messages/en'
import { nl } from '../web/src/i18n/messages/nl'

// Dutch and English: the NL / EN switch, the first-visit language, formats, the html lang attribute and
// the catalogues. These specs run against the shared servers; what they create is prefixed E2E-I18N.

test.use({ timezoneId: 'Europe/Amsterdam' })

const shot = async (page: Page, name: string) => {
  const dir = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name), fullPage: true })
}

let counter = 0
const unique = () => `E2E-I18N-${Date.now()}-${process.pid}-${++counter}`
/** Money and numbers use no-break spaces in Dutch; compare with plain spaces. */
const plain = (s: string | null | undefined) => (s ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()

const nav = (page: Page) => page.getByRole('navigation')
const html = (page: Page) => page.locator('html')
const choose = (page: Page, lang: 'NL' | 'EN') => page.getByRole('button', { name: lang === 'NL' ? 'Nederlands' : 'English', exact: true }).click()
const bodyText = (page: Page) => page.evaluate(() => document.body.innerText)

async function makePart(request: APIRequestContext, priceCents = 123450, stock = 12345) {
  const sku = unique()
  const res = await request.post('/api/parts', { data: { sku, name: `Part ${sku}`, priceCents, stock, minimumStock: 2 } })
  expect(res.status()).toBe(201)
  return (await res.json()) as { id: string; sku: string; name: string }
}

/** A diagnosed repair (one history line) with a 1234.50 euro part, one hour of labour and a quote. */
async function makeRepair(request: APIRequestContext) {
  const c = await (await request.post('/api/customers', { data: { name: 'Ina Lingual', phone: '0611223344', email: 'ina@example.com' } })).json()
  const b = await (await request.post('/api/bikes', {
    data: { customerId: c.id, brand: 'Gazelle', model: 'Tongue', frameNumber: unique(), type: 'cargo' },
  })).json()
  const r = await (await request.post('/api/repairs', { data: { bikeId: b.id, description: 'Rattling bell' } })).json()
  const part = await makePart(request)
  expect((await request.patch(`/api/repairs/${r.id}/status`, { data: { status: 'diagnosed' } })).status()).toBe(200)
  expect((await request.post(`/api/repairs/${r.id}/parts`, { data: { partId: part.id, quantity: 1 } })).status()).toBe(201)
  expect((await request.put(`/api/repairs/${r.id}/labour`, { data: { minutes: 60 } })).status()).toBe(200)
  const quote = await (await request.post(`/api/repairs/${r.id}/quote`)).json()
  return { repair: r as { id: string; number: string }, part, code: quote.code as string, quotePath: quote.path as string }
}

test.afterEach(async ({ request }) => {
  const all = await (await request.get('/api/parts')).json()
  for (const p of all) if (p.sku.startsWith('E2E-I18N-')) await request.delete(`/api/parts/${p.id}`)
})

test('AC1: the NL / EN switch changes the texts without a reload and the choice survives a reload', async ({ page }) => {
  await page.goto('/customers')
  await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true })

  await choose(page, 'NL')
  await expect(page.getByRole('heading', { level: 1, name: 'Klanten' })).toBeVisible()
  for (const name of ['Klanten', 'Werkplaats', 'Onderdelen']) await expect(nav(page).getByRole('link', { name })).toBeVisible()
  await expect(nav(page)).toHaveAttribute('aria-label', 'Hoofdmenu')
  await expect(page.getByRole('combobox', { name: 'Zoek overal' })).toHaveAttribute('placeholder', 'Klant, fiets, framenr. of reparatie…')
  for (const h of ['Klant', 'Telefoon', 'Merk', 'Model', 'Type']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Volgende' })).toBeVisible()
  await expect(page.getByTestId('range')).toHaveText(/^\d+-\d+ van \d+$/)
  await expect(page.getByRole('button', { name: 'Nederlands' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)

  await shot(page, '01-customers-nl.png')

  await choose(page, 'EN')
  await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible()
  await expect(page.getByTestId('range')).toHaveText(/^\d+-\d+ of \d+$/)
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)

  // the choice is kept: Dutch after a reload ...
  await choose(page, 'NL')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Klanten' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('locale'))).toBe('nl')
  // ... and English after another one, also on a page opened by its link
  await choose(page, 'EN')
  await page.goto('/parts')
  await expect(page.getByRole('heading', { level: 1, name: 'Parts' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
})

test('AC1/AC6: every existing page is Dutch after the switch, with no English text or raw key left', async ({ page, request }) => {
  const { repair, code } = await makeRepair(request)
  const pages: { url: string; heading: string; dutch: string[]; english: string[] }[] = [
    { url: '/', heading: 'Spoke & Chain Werkplaats', dutch: ['Klanten', 'Onderdelen'], english: ['Customers', 'Parts', 'Search everything'] },
    {
      url: '/customers', heading: 'Klanten', dutch: ['Alle types', 'Vorige', 'Volgende', 'Telefoon'],
      english: ['All types', 'Previous', 'Phone', 'Brand', 'Search'],
    },
    {
      url: '/workshop', heading: 'Werkplaats', dutch: ['Fiets inchecken', 'Monteur', 'Wacht op onderdelen', 'In reparatie', 'Verplaats naar'],
      english: ['Check in a bike', 'Mechanic', 'Waiting for parts', 'In repair', 'Move to', 'Received', 'Diagnosed', 'Unassigned', 'Ready'],
    },
    {
      url: '/my-day', heading: 'Mijn dag', dutch: ['Monteur'],
      english: ['My day', 'Mechanic', 'repairs', 'Nothing to do today'],
    },
    {
      url: '/workshop/check-in', heading: 'Fiets inchecken', dutch: ['Klant zoeken', 'Nieuwe klant', 'Omschrijving', 'Inchecken'],
      english: ['Find customer', 'New customer', 'Description', 'Mechanic (optional)', 'Unassigned', 'Check in'],
    },
    {
      url: '/parts', heading: 'Onderdelen', dutch: ['Alleen lage voorraad', 'Voorraad aanpassen', 'CSV importeren', 'CSV exporteren', 'Lage voorraad'],
      english: ['Low stock', 'Adjust stock', 'Import CSV', 'Export CSV', 'Price', 'Name', 'Actions'],
    },
    {
      url: '/reports', heading: 'Rapporten', dutch: ['Rapporten'],
      english: ['Reports', 'Time per step', 'Turnaround per week', 'No repairs became ready', 'Loading report', 'Longest'],
    },
    {
      url: `/repairs/${repair.id}`, heading: `Reparatie ${repair.number}`,
      dutch: ['Probleem', 'Eigenaar', 'Geschiedenis', 'Volgende acties', 'Onderdelen en arbeid', 'Nieuwe offerte maken', 'Gediagnosticeerd', 'bakfiets'],
      english: ['Problem', 'Owner', 'History', 'Next actions', 'Parts and labour', 'Make a new quote', 'Unit price', 'Quantity', 'Cancel repair', 'Mark as', 'Labour', 'Diagnosed', 'cargo', 'Frame number', 'Phone'],
    },
    {
      url: `/quote/${code}`, heading: `Offerte voor reparatie ${repair.number}`,
      dutch: ['Probleem', 'Onderdelen en arbeid', 'Subtotaal', 'Totaal incl. btw', 'Goedkeuren', 'Afwijzen', 'Opmerking (optioneel)'],
      english: ['Quote for repair', 'Problem', 'Parts and labour', 'Subtotal', 'Total incl. VAT', 'Approve', 'Decline', 'Remark', 'Unit price'],
    },
  ]
  const keys = Object.keys(en)
  for (const p of pages) {
    await page.goto(p.url)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await choose(page, 'NL')
    await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible()
    await expect(html(page)).toHaveAttribute('lang', 'nl')
    const text = await bodyText(page)
    for (const s of p.dutch) expect(text, `${p.url}: Dutch "${s}"`).toContain(s)
    for (const s of p.english) expect(text, `${p.url}: English "${s}" must be gone`).not.toContain(s)
    for (const k of keys) expect(text, `${p.url}: raw key ${k}`).not.toContain(k)
    // a page that opens in Dutch stays Dutch when the data loads again
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible()
    await choose(page, 'EN')
    await expect(page.getByRole('heading', { level: 1, name: p.heading })).toHaveCount(0)
    await expect(html(page)).toHaveAttribute('lang', 'en')
  }
  // the customer's link has no navigation bar, yet the customer can still switch the language
  await page.goto(`/quote/${code}`)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await choose(page, 'NL')
  await expect(page.getByRole('heading', { level: 1, name: `Offerte voor reparatie ${repair.number}` })).toBeVisible()
  await shot(page, '02-quote-nl.png')
})

test('AC1: search results, alerts and dialogs follow the language without a reload', async ({ page, request }) => {
  const { repair } = await makeRepair(request)
  await page.goto('/customers')
  const box = page.locator('.global-search input')
  await box.fill('zzzzqq')
  await expect(page.getByText('No results for “zzzzqq”')).toBeVisible()
  await choose(page, 'NL')
  await box.focus() // the switch is outside the search box, which closes the list; focusing opens it again
  await expect(page.getByText('Geen resultaten voor “zzzzqq”')).toBeVisible()
  await box.fill(repair.number)
  const results = page.getByRole('listbox', { name: 'Zoekresultaten' })
  await expect(results.getByText('Reparaties', { exact: true })).toBeVisible()
  await expect(results).toContainText('Gediagnosticeerd')
  await choose(page, 'EN')
  await box.focus()
  await expect(page.getByRole('listbox', { name: 'Search results' }).getByText('Repairs', { exact: true })).toBeVisible()
  await expect(page.getByRole('listbox', { name: 'Search results' })).toContainText('Diagnosed')

  // an alert that is already on the page is worded again: the conflict notice of the repair page
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByTestId('status')).toContainText('Diagnosed')
  expect((await request.patch(`/api/repairs/${repair.id}/status`, { data: { status: 'cancelled' } })).status()).toBe(200)
  await page.getByRole('button', { name: 'Mark as In repair' }).click()
  const notice = page.getByTestId('conflict-notice')
  await expect(notice).toContainText('This repair was changed by someone else. Your change was not saved.')
  await expect(notice).toContainText('Status: Diagnosed → Cancelled')
  await choose(page, 'NL')
  await expect(notice).toContainText('Deze reparatie is door iemand anders gewijzigd. Je wijziging is niet opgeslagen.')
  await expect(notice).toContainText('Status: Gediagnosticeerd → Geannuleerd')
  await expect(page.getByTestId('locked-note')).toContainText('Deze reparatie is geannuleerd')
  await shot(page, '03-conflict-nl.png')

  // the dialog of the Parts page (it is modal, so the language is chosen before it opens)
  await page.goto('/parts')
  await page.getByRole('button', { name: 'Voorraad aanpassen' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading')).toContainText('Voorraad aanpassen:')
  await dialog.getByRole('button', { name: 'Opslaan' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Het aantal moet een geheel getal zijn en niet nul.')
  await page.keyboard.press('Escape')
  await choose(page, 'EN')
  await page.getByRole('button', { name: 'Adjust stock' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('Amount must be a whole number other than zero.')
})

test.describe('AC2: the first visit follows the browser language', () => {
  const cases: [string, 'nl' | 'en'][] = [
    ['nl-NL', 'nl'], ['nl-BE', 'nl'], ['nl', 'nl'],
    ['en-US', 'en'], ['en-GB', 'en'], ['de-DE', 'en'], ['fr-FR', 'en'], ['es-ES', 'en'],
  ]
  for (const [locale, expected] of cases) {
    test(`${locale} gives ${expected === 'nl' ? 'Dutch' : 'English'}`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ locale, baseURL })
      const page = await context.newPage()
      await page.goto('/customers')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(expected === 'nl' ? 'Klanten' : 'Customers')
      await expect(html(page)).toHaveAttribute('lang', expected)
      expect(await page.evaluate(() => localStorage.getItem('locale'))).toBeNull()
      await expect(page.getByRole('button', { name: expected === 'nl' ? 'Nederlands' : 'English' })).toHaveAttribute('aria-pressed', 'true')
      if (locale === 'nl-NL') await shot(page, '04-first-visit-nl.png')
      if (locale === 'de-DE') await shot(page, '05-first-visit-de-english.png')
      await context.close()
    })
  }

  test('a stored choice wins over the browser language', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale: 'nl-NL', baseURL })
    await context.addInitScript(() => { if (!localStorage.getItem('locale')) localStorage.setItem('locale', 'en') })
    const page = await context.newPage()
    await page.goto('/customers')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers')
    await expect(html(page)).toHaveAttribute('lang', 'en')
    await context.close()
  })
})

test('AC3: money, numbers and dates follow the language', async ({ page, request }) => {
  const { repair, part, quotePath } = await makeRepair(request)
  // money and numbers in a table (price 123450 cents, stock 12345 minus the one on the repair)
  await page.goto('/parts')
  const row = page.locator(`tr[data-sku="${part.sku}"]`)
  await expect(row).toBeVisible()
  expect(plain(await row.getByRole('cell').nth(2).textContent())).toBe('€1,234.50')
  await expect(row.getByTestId('stock')).toHaveText('12,344')
  await choose(page, 'NL')
  expect(plain(await row.getByRole('cell').nth(2).textContent())).toBe('€ 1.234,50')
  await expect(row.getByTestId('stock')).toHaveText('12.344')
  await shot(page, '06-parts-nl.png')
  await choose(page, 'EN')
  expect(plain(await row.getByRole('cell').nth(2).textContent())).toBe('€1,234.50')

  // the repair page: money and dates of the history and of the repair
  await page.goto(`/repairs/${repair.id}`)
  await expect(page.getByTestId('running-total')).toHaveText('€1,294.50')
  await expect(page.getByTestId('line-total')).toHaveText('€1,234.50')
  const stamp = await page.locator('main ol time').getAttribute('datetime')
  const at = new Date(stamp!)
  const parts = (tag: string) => {
    const f = new Intl.DateTimeFormat(tag, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' })
    return plain(f.format(at))
  }
  const day = (d: number, m: number, y: number, sep: string) => [String(d).padStart(2, '0'), String(m).padStart(2, '0'), y].join(sep)
  const ams = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Amsterdam' }).formatToParts(at)
  const get = (t: string) => Number(ams.find((x) => x.type === t)!.value)
  const time = page.locator('main ol time')
  expect(plain(await time.textContent())).toBe(parts('en-GB'))
  expect(plain(await time.textContent())).toMatch(new RegExp(`^${day(get('day'), get('month'), get('year'), '/')},? \\d{2}:\\d{2}$`))
  await choose(page, 'NL')
  await expect(page.getByTestId('running-total')).toHaveText(/^€\s1\.294,50$/)
  expect(plain(await page.getByTestId('line-total').textContent())).toBe('€ 1.234,50')
  expect(plain(await time.textContent())).toBe(parts('nl-NL'))
  expect(plain(await time.textContent())).toMatch(new RegExp(`^${day(get('day'), get('month'), get('year'), '-')},? \\d{2}:\\d{2}$`))
  expect(plain(await page.getByTestId('updated').textContent())).toMatch(/^\d{2}-\d{2}-\d{4},? \d{2}:\d{2}$/)
  await expect(page.getByTestId('quote-section')).toContainText('€ 1.294,50')
  await shot(page, '07-repair-nl.png')

  // the customer's quote: 1234.50 + 60.00 = 1294.50, VAT 21% = 271.85 (rounded half up), total 1566.35
  await page.goto(quotePath)
  await expect(page.getByTestId('quote-total')).toHaveText(/^€\s1\.566,35$/)
  expect(plain(await page.getByTestId('quote-vat').textContent())).toBe('€ 271,85')
  await choose(page, 'EN')
  await expect(page.getByTestId('quote-total')).toHaveText('€1,566.35')
  await expect(page.getByTestId('quote-vat')).toHaveText('€271.85')
})

test('AC3: the CSV import preview and counts use the language of the page', async ({ page, request }) => {
  const part = await makePart(request, 123450, 3)
  const csv = `sku,name,price,stock,minimum\n${part.sku},${part.name},2500.00,3,2\n`
  await page.goto('/parts')
  await choose(page, 'NL')
  await page.getByTestId('csv-file').setInputFiles({ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  const preview = page.getByTestId('csv-preview')
  await expect(preview).toContainText('Voorbeeld: 0 nieuw, 1 gewijzigd, 0 ongewijzigd, 0 ongeldig')
  expect(plain(await preview.locator('tr[data-status="changed"]').textContent())).toContain('prijs: € 1.234,50 → € 2.500,00')
  await choose(page, 'EN')
  await expect(preview).toContainText('Preview: 0 new, 1 changed, 0 unchanged, 0 invalid')
  expect(plain(await preview.locator('tr[data-status="changed"]').textContent())).toContain('price: €1,234.50 → €2,500.00')
  // the CSV file stays language independent: price 12,50 and 12.50 are read in both languages
  const bad = `sku,name,price,stock,minimum\nE2E-I18N-BAD,Bad,abc,1,1\nE2E-I18N-DEC,Dec,12,50,1,1\n`
  await page.getByTestId('csv-file').setInputFiles({ name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from(bad) })
  await expect(preview).toContainText('Line 2: Price must be a number like 12.50 or 12,50')
  await choose(page, 'NL')
  await expect(preview).toContainText('Regel 2: De prijs moet een getal zijn zoals 12.50 of 12,50')
})

test('AC4: the html lang attribute matches the language after the first load, a switch and a reload', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ locale: 'nl-NL', baseURL })
  const page = await context.newPage()
  await page.goto('/workshop')
  await expect(html(page)).toHaveAttribute('lang', 'nl')
  await expect(page).toHaveTitle('Spoke & Chain Werkplaats')
  await choose(page, 'EN')
  await expect(html(page)).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('Spoke & Chain Workshop')
  await page.reload()
  await expect(html(page)).toHaveAttribute('lang', 'en')
  await choose(page, 'NL')
  await expect(html(page)).toHaveAttribute('lang', 'nl')
  await page.reload()
  await expect(html(page)).toHaveAttribute('lang', 'nl')
  // moving to another page keeps both in step
  await nav(page).getByRole('link', { name: 'Onderdelen' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Onderdelen' })).toBeVisible()
  await expect(html(page)).toHaveAttribute('lang', 'nl')
  await shot(page, '08-html-lang-nl.png')
  await context.close()

  // an English first visit
  const en = await browser.newContext({ locale: 'en-US', baseURL })
  const p2 = await en.newPage()
  await p2.goto('/')
  await expect(html(p2)).toHaveAttribute('lang', 'en')
  await en.close()
})

test('AC5: every key exists in both languages (the unit test and the compiler check the same)', async ({ page }) => {
  expect(compareCatalogues(en, nl, 'en', 'nl')).toEqual([])
  // the check itself reports a key that exists in one language only
  expect(compareCatalogues({ ...en, 'only.english': 'x' }, nl, 'en', 'nl')).toEqual(['"only.english" exists in en but not in nl'])
  const { 'nav.parts': _dropped, ...withoutOne } = nl
  expect(compareCatalogues(en, withoutOne, 'en', 'nl')).toEqual(['"nav.parts" exists in en but not in nl'])
  // and Dutch really is Dutch: the navigation texts differ from the English ones
  for (const k of ['nav.customers', 'nav.workshop', 'nav.parts', 'common.retry'] as const) expect(nl[k]).not.toBe(en[k])
  await page.goto('/')
  await shot(page, '09-catalogues.png')
})
