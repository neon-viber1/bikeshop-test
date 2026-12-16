import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shot = async (page: Page, name: string) => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  await page.screenshot({ path: path.join(d, name) })
}

const rows = (page: Page) => page.locator('tbody tr')
const range = (page: Page) => page.getByTestId('range')
const col = async (page: Page, i: number) =>
  (await rows(page).locator(`td:nth-child(${i})`).allTextContents()).map((s) => s.trim())

test('AC1: nav link opens /customers with the bikes table', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Customers' }).click()
  await expect(page).toHaveURL(/\/customers$/)
  for (const h of ['Customer', 'Phone', 'Brand', 'Model', 'Type']) {
    await expect(page.getByRole('columnheader', { name: h })).toBeVisible()
  }
  await expect(rows(page).first()).toContainText('Anna Kowalski')
  await shot(page, '01-customers-list.png')
})

test('AC2: 20 rows per page, range text and disabled buttons', async ({ page }) => {
  await page.goto('/customers')
  await expect(rows(page)).toHaveCount(20)
  await expect(range(page)).toHaveText('1-20 of 25')
  await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled()
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(rows(page)).toHaveCount(5)
  await expect(range(page)).toHaveText('21-25 of 25')
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled()
  await shot(page, '02-page-2.png')
})

for (const [label, idx] of [['Customer', 1], ['Brand', 3]] as const) {
  test(`AC3: sorting by ${label} toggles direction and aria-sort`, async ({ page }) => {
    await page.goto('/customers')
    const th = page.getByRole('columnheader', { name: label })
    const other = page.getByRole('columnheader', { name: label === 'Customer' ? 'Brand' : 'Customer' })
    const cmp = (a: string, b: string) => a.localeCompare(b)
    await th.getByRole('button').click()
    await expect(th).toHaveAttribute('aria-sort', 'ascending')
    await expect(other).toHaveAttribute('aria-sort', 'none')
    await expect(th).toContainText('▲')
    await expect.poll(async () => {
      const v = await col(page, idx)
      return v.length === 20 && JSON.stringify(v) === JSON.stringify([...v].sort(cmp))
    }).toBe(true)
    await shot(page, '03-sorted.png')
    const firstAsc = (await col(page, idx))[0]
    await th.getByRole('button').click()
    await expect(th).toHaveAttribute('aria-sort', 'descending')
    await expect(th).toContainText('▼')
    await expect.poll(async () => {
      const v = await col(page, idx)
      return v.length === 20 && JSON.stringify(v) === JSON.stringify([...v].sort(cmp).reverse())
    }).toBe(true)
    expect((await col(page, idx))[0]).not.toBe(firstAsc)
  })
}

test('AC4: search and type filter narrow the list and reset to page 1', async ({ page }) => {
  await page.goto('/customers?page=2')
  await expect(range(page)).toHaveText('21-25 of 25')
  await page.getByLabel('Search', { exact: true }).fill('Gazelle')
  await expect(range(page)).toHaveText('1-2 of 2')
  await expect(page).not.toHaveURL(/page=/)
  expect(await col(page, 3)).toEqual(['Gazelle', 'Gazelle'])

  await page.goto('/customers?page=2')
  await expect(range(page)).toHaveText('21-25 of 25')
  await page.getByLabel('Type').selectOption('cargo')
  await expect(range(page)).toHaveText('1-5 of 5')
  await expect(page).not.toHaveURL(/page=/)
  expect(new Set(await col(page, 5))).toEqual(new Set(['cargo']))
  await shot(page, '04-filtered.png')
})

test('AC5: state lives in the URL; reload, shared link, Back/Forward', async ({ page, context }) => {
  await page.goto('/customers')
  await page.getByLabel('Search', { exact: true }).fill('a')
  await expect(page).toHaveURL(/q=a/)
  await page.getByLabel('Type').selectOption('city')
  await expect(page).toHaveURL(/type=city/)
  await page.getByRole('columnheader', { name: 'Brand' }).getByRole('button').click()
  await expect(page).toHaveURL(/sort=brand/)
  const url = page.url()
  const q = new URL(url).searchParams
  expect([q.get('q'), q.get('type'), q.get('sort')]).toEqual(['a', 'city', 'brand'])
  const before = await rows(page).allTextContents()
  const text = await range(page).textContent()

  await page.reload()
  await expect(range(page)).toHaveText(text!)
  expect(await rows(page).allTextContents()).toEqual(before)
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('a')
  await expect(page.getByLabel('Type')).toHaveValue('city')

  const other = await context.newPage()
  await other.goto(url)
  await expect(range(other)).toHaveText(text!)
  expect(await rows(other).allTextContents()).toEqual(before)
  await other.close()

  await page.goBack()
  await expect(page).not.toHaveURL(/sort=/)
  await expect(page).toHaveURL(/type=city/)
  await expect(page.getByLabel('Type')).toHaveValue('city')
  await page.goBack()
  await expect(page).not.toHaveURL(/type=/)
  await expect(page.getByLabel('Type')).toHaveValue('')
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('a')
  await page.goBack()
  await expect(page).not.toHaveURL(/q=/)
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('')
  await expect(range(page)).toHaveText('1-20 of 25')
  await page.goForward()
  await expect(page.getByLabel('Search', { exact: true })).toHaveValue('a')
  await shot(page, '05-url-state.png')
})

test('AC6: a slow earlier search never replaces a later one', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let slowSeen = false
  await page.route('**/api/bikes?**', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q')
    if (q === 'Trek') {
      slowSeen = true
      await gate
    }
    await route.continue().catch(() => {})
  })
  await page.goto('/customers')
  await expect(rows(page)).toHaveCount(20)
  await page.getByLabel('Search', { exact: true }).fill('Trek')
  await expect.poll(() => slowSeen).toBe(true)
  await page.getByLabel('Search', { exact: true }).fill('Cube')
  await expect(range(page)).toHaveText('1-2 of 2')
  release()
  await page.waitForTimeout(500)
  await expect(range(page)).toHaveText('1-2 of 2')
  expect(new Set(await col(page, 3))).toEqual(new Set(['Cube']))
  await shot(page, '06-latest-wins.png')
})

test('AC7: loading, empty and error states with Retry', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/bikes?**', async (route) => {
    await gate
    await route.continue().catch(() => {})
  })
  await page.goto('/customers')
  await expect(page.getByRole('status')).toHaveText('Loading…')
  await shot(page, '07-loading.png')
  release()
  await expect(rows(page)).toHaveCount(20)
  await page.unroute('**/api/bikes?**')

  await page.getByLabel('Search', { exact: true }).fill('zzzz-no-match')
  await expect(page.getByText('No bikes found')).toBeVisible()
  await shot(page, '08-empty.png')

  let fail = true
  await page.route('**/api/bikes?**', (route) =>
    fail ? route.fulfill({ status: 500, json: { error: 'boom' } }) : route.continue())
  await page.goto('/customers')
  await expect(page.getByRole('alert')).toContainText('Could not load bikes')
  await shot(page, '09-error.png')
  fail = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(rows(page)).toHaveCount(20)
  await expect(page.getByRole('alert')).toHaveCount(0)
})
