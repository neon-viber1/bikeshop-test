import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const API = 'http://localhost:3001'
const FIX = path.join(__dirname, 'fixtures')
const fixture = (n: string) => path.join(FIX, n)

const shot = async (page: Page, name: string) => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  await page.screenshot({ path: path.join(d, name) })
}

interface P { id: string; sku: string; name: string; priceCents: number; stock: number; minimumStock: number }
const all = async (request: APIRequestContext): Promise<P[]> => (await request.get(`${API}/api/parts`)).json()
const bySku = async (request: APIRequestContext, sku: string) => (await all(request)).find((p) => p.sku === sku)
const mk = async (request: APIRequestContext, sku: string, name: string, priceCents: number, stock: number, minimumStock: number) => {
  const res = await request.post(`${API}/api/parts`, { data: { sku, name, priceCents, stock, minimumStock } })
  expect(res.status()).toBe(201)
}
const e2eCount = async (request: APIRequestContext) => (await all(request)).filter((p) => p.sku.startsWith('E2E-')).length
const pick = async (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => {
  await page.goto('/parts')
  await page.getByLabel('Import CSV').setInputFiles(file)
}
const preview = (page: Page) => page.getByTestId('csv-preview')

test.afterEach(async ({ request }) => {
  for (const p of await all(request)) if (p.sku.startsWith('E2E-')) await request.delete(`${API}/api/parts/${p.id}`)
})

test('AC1: comma and semicolon files with both price formats are read', async ({ page, request }) => {
  await pick(page, fixture('parts-comma.csv'))
  await expect(preview(page).locator('tr[data-status="new"]')).toHaveCount(2)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Added 2')
  expect((await bySku(request, 'E2E-IMP-1'))?.priceCents).toBe(1250)
  expect((await bySku(request, 'E2E-IMP-2'))?.priceCents).toBe(725)

  await page.getByLabel('Import CSV').setInputFiles(fixture('parts-semicolon.csv'))
  await expect(preview(page).locator('tr[data-status="new"]')).toHaveCount(2)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Added 2')
  expect((await bySku(request, 'E2E-IMP-3'))?.priceCents).toBe(1250)
  expect((await bySku(request, 'E2E-IMP-4'))?.priceCents).toBe(999)
  await expect(page.locator('tr[data-sku="E2E-IMP-3"]')).toContainText('€ 12,50')
  await shot(page, '20-import-comma-semicolon.png')
})

test('AC2: preview classifies rows and saves nothing', async ({ page, request }) => {
  await mk(request, 'E2E-IMP-1', 'Test bell', 999, 10, 2)
  await mk(request, 'E2E-IMP-2', 'Test horn', 725, 4, 1)
  await pick(page, fixture('parts-mixed.csv'))
  const pv = preview(page)
  await expect(pv.locator('tr[data-status="new"]')).toContainText('New')
  await expect(pv.locator('tr[data-status="changed"]')).toContainText('price: € 9,99 → € 12,50')
  await expect(pv.locator('tr[data-status="unchanged"]')).toContainText('Unchanged')
  await expect(pv.locator('tr[data-status="invalid"]')).toContainText('Line 5: Price must be a number like 12.50 or 12,50')
  expect(await bySku(request, 'E2E-IMP-5')).toBeUndefined()
  expect((await bySku(request, 'E2E-IMP-1'))?.priceCents).toBe(999)
  await shot(page, '21-import-preview.png')
})

test('AC3: Import saves new and changed rows, skips invalid, shows counts', async ({ page, request }) => {
  await mk(request, 'E2E-IMP-1', 'Test bell', 999, 10, 2)
  await mk(request, 'E2E-IMP-2', 'Test horn', 725, 4, 1)
  await pick(page, fixture('parts-mixed.csv'))
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Added 1, changed 1, skipped 1')
  await expect(page.locator('tr[data-sku="E2E-IMP-5"]')).toBeVisible()
  await expect(page.locator('tr[data-sku="E2E-IMP-1"]')).toContainText('€ 12,50')
  expect(await bySku(request, 'E2E-IMP-6')).toBeUndefined()
  await expect(preview(page)).toHaveCount(0)
  await shot(page, '22-import-result.png')
})

test('AC4: quoted fields and a BOM are read correctly', async ({ page, request }) => {
  await pick(page, fixture('parts-quoted.csv'))
  await expect(preview(page).locator('tr[data-status="new"]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Added 1')
  expect((await bySku(request, 'E2E-IMP-7'))?.name).toBe('Chain, 9"-speed\nlong')
  await shot(page, '23-import-quoted.png')
})

test('AC5: oversized files and files without required columns are refused', async ({ page, request }) => {
  await pick(page, { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(1048577, 'a') })
  await expect(page.getByRole('alert')).toHaveText('File is too large (maximum 1 MB).')
  await expect(preview(page)).toHaveCount(0)
  await page.getByLabel('Import CSV').setInputFiles(fixture('parts-no-columns.csv'))
  await expect(page.getByRole('alert')).toHaveText('Missing required column(s): minimum')
  await expect(preview(page)).toHaveCount(0)
  expect(await e2eCount(request)).toBe(0)
  await shot(page, '24-import-refused.png')
})

test('AC6: formula-like values are plain text and exported with a leading quote', async ({ page, request }) => {
  await pick(page, fixture('parts-formula.csv'))
  for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd']) {
    await expect(preview(page).getByRole('cell', { name: v, exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Added 4')
  for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd']) {
    await expect(page.locator('table tbody td', { hasText: v }).first()).toHaveText(v)
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('parts.csv')
  const text = fs.readFileSync((await download.path())!, 'utf8')
  expect(text.split('\r\n')[0]).toBe('sku,name,price,stock,minimum')
  for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd']) expect(text).toContain(`,'${v},`)
  expect(text).not.toMatch(/,[=+\-@]/)
  await shot(page, '25-export-formula.png')
})

test('AC7: example files are kept in e2e/fixtures', async ({ page }) => {
  for (const f of ['comma', 'semicolon', 'mixed', 'quoted', 'no-columns', 'formula']) {
    expect(fs.existsSync(fixture(`parts-${f}.csv`))).toBe(true)
  }
  expect(fs.readFileSync(fixture('parts-quoted.csv')).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
  await pick(page, fixture('parts-comma.csv'))
  await expect(preview(page)).toBeVisible()
  await shot(page, '26-fixtures.png')
})
