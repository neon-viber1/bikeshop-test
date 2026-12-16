import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const API = 'http://localhost:3001'

const shot = async (page: Page, name: string) => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  await page.screenshot({ path: path.join(d, name) })
}

let n = 0
const uniq = () => `E2E-${Date.now().toString(36)}-${process.pid}-${n++}`

interface P { id: string; sku: string; stock: number; minimumStock: number }

async function mk(request: APIRequestContext, stock: number, minimumStock: number, priceCents = 1250): Promise<P> {
  const sku = uniq()
  const res = await request.post(`${API}/api/parts`, {
    data: { sku, name: `Part ${sku}`, priceCents, stock, minimumStock },
  })
  expect(res.status()).toBe(201)
  return res.json()
}
const lowCount = async (request: APIRequestContext) =>
  (await (await request.get(`${API}/api/parts?lowStock=true`)).json()).length as number
const row = (page: Page, p: P) => page.locator(`tr[data-sku="${p.sku}"]`)
const badge = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByTestId('low-stock-badge')

test.afterEach(async ({ request }) => {
  const all = await (await request.get(`${API}/api/parts`)).json()
  for (const p of all) if (p.sku.startsWith('E2E-')) await request.delete(`${API}/api/parts/${p.id}`)
})

test('AC1: Parts nav link opens a table with price formatting', async ({ page, request }) => {
  const p = await mk(request, 10, 2, 1250)
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Parts/ }).click()
  await expect(page).toHaveURL(/\/parts$/)
  for (const h of ['SKU', 'Name', 'Price', 'Stock', 'Minimum']) {
    await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
  }
  await expect(row(page, p).getByRole('cell', { name: '€ 12,50', exact: true })).toBeVisible()
  await shot(page, '10-parts-table.png')
})

test('AC2: low parts are marked with text and symbol and can be filtered', async ({ page, request }) => {
  const low = await mk(request, 2, 2)
  const ok = await mk(request, 3, 2)
  await page.goto('/parts')
  await expect(row(page, low)).toContainText('Low stock')
  await expect(row(page, low)).toContainText('⚠')
  await expect(row(page, ok)).not.toContainText('Low stock')
  await expect(row(page, ok)).not.toContainText('⚠')
  await page.getByLabel('Low stock only').check()
  await expect(row(page, low)).toBeVisible()
  await expect(row(page, ok)).toHaveCount(0)
  expect(await page.locator('tbody tr').count()).toBe(await lowCount(request))
  await expect(page.locator('tbody tr', { hasNotText: 'Low stock' })).toHaveCount(0)
  await shot(page, '11-low-stock-filter.png')
})

test('AC3: adjusting stock updates the table without reload; invalid input is rejected', async ({ page, request }) => {
  const p = await mk(request, 10, 2)
  await page.goto('/parts')
  await page.evaluate(() => ((window as any).__marker = 'same-page'))
  await row(page, p).getByRole('button', { name: 'Adjust stock' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()

  await dialog.getByLabel('Amount').fill('5')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('reason')
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Amount').fill('0')
  await dialog.getByLabel('Reason').fill('x')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('whole number')
  await dialog.getByLabel('Amount').fill('1.5')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('whole number')

  await dialog.getByLabel('Amount').fill('5')
  await dialog.getByLabel('Reason').fill('delivery')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, p).getByTestId('stock')).toHaveText('15')

  await row(page, p).getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByLabel('Amount').fill('-3')
  await page.getByLabel('Reason').fill('sale')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, p).getByTestId('stock')).toHaveText('12')
  expect(await page.evaluate(() => (window as any).__marker)).toBe('same-page')
  await shot(page, '12-adjust-saved.png')
})

test('AC4: a refused change keeps the dialog open with the typed values', async ({ page, request }) => {
  const p = await mk(request, 1, 0)
  await page.goto('/parts')
  await row(page, p).getByRole('button', { name: 'Adjust stock' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('-5')
  await dialog.getByLabel('Reason').fill('sale')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveText('insufficient stock')
  await expect(dialog.getByLabel('Amount')).toHaveValue('-5')
  await expect(dialog.getByLabel('Reason')).toHaveValue('sale')
  await expect(row(page, p).getByTestId('stock')).toHaveText('1')
  await shot(page, '13-adjust-refused.png')
})

test('AC5: dialog works with the keyboard alone', async ({ page, request }) => {
  const p = await mk(request, 10, 2)
  await page.goto('/parts')
  const button = row(page, p).getByRole('button', { name: 'Adjust stock' })
  await button.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Amount')).toBeFocused()
  const inside = () => page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab')
    expect(await inside()).toBe(true)
  }
  await dialog.getByLabel('Amount').focus()
  await page.keyboard.press('Shift+Tab')
  expect(await inside()).toBe(true)
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await shot(page, '14-dialog-keyboard.png')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(button).toBeFocused()
})

test('AC6: nav badge shows the low count and follows adjustments', async ({ page, request }) => {
  const a = await mk(request, 10, 2)
  const b = await mk(request, 1, 2)
  await page.goto('/parts')
  const n0 = await lowCount(request)
  await expect(badge(page)).toContainText(String(n0))
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /^Parts/ })).toContainText('parts low on stock')

  await row(page, a).getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByLabel('Amount').fill('-9')
  await page.getByLabel('Reason').fill('sale')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(badge(page)).toContainText(String(n0 + 1))
  await shot(page, '15-badge-up.png')

  await row(page, b).getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByLabel('Amount').fill('10')
  await page.getByLabel('Reason').fill('delivery')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(badge(page)).toContainText(String(n0))
})

test('AC5: with the filter on, focus stays in the page when the saved row leaves the table', async ({ page, request }) => {
  const p = await mk(request, 1, 2)
  await page.goto('/parts')
  await page.getByLabel('Low stock only').check()
  await row(page, p).getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByLabel('Amount').fill('10')
  await page.getByLabel('Reason').fill('delivery')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(row(page, p)).toHaveCount(0)
  await expect(page.getByLabel('Low stock only')).toBeFocused()
})

test('AC3/AC6: Escape during a pending save does not close the dialog or lose the update', async ({ page, request }) => {
  const a = await mk(request, 10, 2)
  const n0 = await lowCount(request)
  await page.route('**/api/parts/*/stock', async (route) => {
    await new Promise((r) => setTimeout(r, 600))
    await route.continue()
  })
  await page.goto('/parts')
  await row(page, a).getByRole('button', { name: 'Adjust stock' }).click()
  await page.getByLabel('Amount').fill('-9')
  await page.getByLabel('Reason').fill('sale')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(row(page, a).getByTestId('stock')).toHaveText('1')
  await expect(badge(page)).toContainText(String(n0 + 1))
})
