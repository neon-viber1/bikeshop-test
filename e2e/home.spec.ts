import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const shotDir = () => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  return d
}

test('home page shows heading and navigation, saves screenshot', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Spoke & Chain Workshop' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main' })
  for (const [name, href] of [['Customers', '/customers'], ['Workshop', '/workshop'], ['Reports', '/reports'], ['Parts', '/parts']]) {
    await expect(nav.getByRole('link', { name })).toHaveAttribute('href', href)
  }
  const file = path.join(shotDir(), 'home.png')
  await page.screenshot({ path: file })
  expect(fs.statSync(file).size).toBeGreaterThan(0)
  if (process.env.TEST_CASE_SCREENSHOT_DIR) {
    const local = path.join(__dirname, 'screenshots', 'home.png')
    await page.screenshot({ path: local })
  }
})

test('nav links navigate and deep links load', async ({ page }) => {
  await page.goto('/')
  for (const name of ['Customers', 'Workshop', 'Parts']) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click()
    await expect(page).toHaveURL(new RegExp('/' + name.toLowerCase() + '$'))
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await page.goto('/' + name.toLowerCase())
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  }
  if (process.env.TEST_CASE_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(shotDir(), '02-nav-parts.png') })
  }
})
