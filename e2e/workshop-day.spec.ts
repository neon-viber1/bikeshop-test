import { test, expect } from './repair-request'
import type { Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

// One repair, from the counter to collection. Every step is done in the browser and ends with a
// full-page screenshot e2e/screenshots/workshop-day-NN-<step>.png (or $TEST_CASE_SCREENSHOT_DIR),
// which is also attached to the Playwright report.
// It runs on the separate server pair of the check-in specs (see playwright.config.ts).

const shotDir = () => {
  const d = process.env.TEST_CASE_SCREENSHOT_DIR || path.join(__dirname, 'screenshots')
  fs.mkdirSync(d, { recursive: true })
  return d
}

// Monday (always an open day) of a random week 2 to 60 weeks ahead, so repeated runs do not fill one day
function planningDay() {
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date())
  const [y, m, d] = now.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 7 * (2 + Math.floor(Math.random() * 59)))
  return t.toISOString().slice(0, 10)
}

test('a day in the workshop: check-in, plan, part and labour, approved quote, ready, collected', async ({ page, request, browser, baseURL }, info) => {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase()
  const frame = `E2E-DAY-${tag}`
  const shots: string[] = []
  const shot = async (target: Page, name: string) => {
    const file = path.join(shotDir(), name)
    await target.screenshot({ path: file, fullPage: true })
    expect(fs.statSync(file).size).toBeGreaterThan(0)
    await info.attach(name, { path: file, contentType: 'image/png' })
    shots.push(name)
  }

  // setup (not one of the six steps): a part of 50.00 on the shelf
  const partRes = await request.post('/api/parts', { data: { sku: frame, name: `Brake pad ${tag}`, priceCents: 5000, stock: 10, minimumStock: 0 } })
  expect(partRes.status()).toBe(201)
  const part = (await partRes.json()) as { id: string; name: string }

  try {
    let repairId = ''
    let number = ''
    const status = (s: string) => expect(page.getByTestId('status')).toContainText(s)

    await test.step('1 check in the bike', async () => {
      await page.goto('/workshop/check-in')
      await page.getByRole('button', { name: 'New customer' }).click()
      await page.getByLabel('Name', { exact: true }).fill(`Day ${tag}`)
      await page.getByLabel('Phone').fill(`+31 6 ${Math.floor(10000000 + Math.random() * 89999999)}`)
      await page.getByLabel('Email (optional)').fill(`day-${tag.toLowerCase()}@e2e.example.com`)
      await page.getByLabel('Brand').fill('Gazelle')
      await page.getByLabel('Model').fill('Day Model')
      await page.getByLabel('Frame number').fill(frame)
      await page.getByLabel('Type').selectOption('city')
      await page.getByLabel('Description').fill('Rear brake squeals')
      await page.getByRole('button', { name: 'Check in' }).click()
      const registered = page.getByRole('status')
      await expect(registered).toHaveText(/Repair R-\d{4} registered/)
      number = /R-\d{4}/.exec((await registered.textContent()) ?? '')![0]
      const bikes = await (await request.get(`/api/bikes?q=${frame}`)).json()
      expect(bikes.total).toBe(1)
      const repairs = await (await request.get(`/api/repairs?bikeId=${bikes.items[0].id}`)).json()
      expect(repairs).toHaveLength(1)
      expect(repairs[0].number).toBe(number)
      expect(repairs[0].status).toBe('received')
      repairId = repairs[0].id
      await shot(page, 'workshop-day-01-check-in.png')
    })

    await test.step('2 plan the repair', async () => {
      const date = planningDay()
      await page.goto(`/planning?week=${date}`)
      await page.getByTestId('plan-repair-select').selectOption(repairId)
      await page.getByTestId('plan-mechanic').selectOption('mech-1')
      await page.getByTestId('plan-day').selectOption(date)
      await page.getByTestId('plan-hours').fill('2')
      await page.getByTestId('plan-submit').click()
      await expect(page.getByTestId(`planning-cell-mech-1-${date}`)).toContainText('2 / 8 h')
      await expect.poll(async () => (await (await request.get(`/api/repairs/${repairId}`)).json()).plan)
        .toMatchObject({ mechanicId: 'mech-1', date, hours: 2 })
      await shot(page, 'workshop-day-02-plan.png')
      // diagnose it on the repair page
      await page.goto(`/repairs/${repairId}`)
      await page.getByRole('button', { name: 'Mark as Diagnosed' }).click()
      await status('Diagnosed')
    })

    await test.step('3 add a part and labour', async () => {
      await page.getByTestId('part-select').selectOption(part.id)
      await page.getByTestId('new-part-qty').fill('1')
      await page.getByTestId('add-part').click()
      await expect(page.getByTestId('part-row')).toHaveCount(1)
      await page.getByTestId('labour-minutes').selectOption('60')
      await expect(page.getByTestId('labour-total')).toHaveText('€60.00')
      // parts 50.00 + labour 60.00
      await expect(page.getByTestId('running-total')).toHaveText('€110.00')
      await shot(page, 'workshop-day-03-part-and-labour.png')
    })

    await test.step('4 the customer approves the quote', async () => {
      await page.getByTestId('create-quote').click()
      // 110.00 + 21% VAT = 133.10, above 100.00 so approval is needed
      await expect(page.getByTestId('quote-total')).toHaveText('€133.10')
      const href = (await page.getByTestId('quote-link').getAttribute('href'))!
      const context = await browser.newContext({ baseURL })
      try {
        const customer = await context.newPage()
        await customer.goto(href)
        await expect(customer.getByTestId('quote-total')).toHaveText('€133.10')
        await customer.getByTestId('quote-remark').fill('Go ahead, thanks')
        await customer.getByTestId('approve-quote').click()
        await expect(customer.getByTestId('quote-outcome')).toContainText('Approved')
        await shot(customer, 'workshop-day-04-quote-approved.png')
      } finally {
        await context.close()
      }
      await page.reload()
      await expect(page.getByTestId('quote-status')).toContainText('approved')
      await page.getByRole('button', { name: 'Mark as In repair' }).click()
      await status('In repair')
    })

    await test.step('5 finish the repair', async () => {
      await page.getByRole('button', { name: 'Mark as Ready' }).click()
      await status('Ready')
      expect((await (await request.get(`/api/parts/${part.id}`)).json()).stock).toBe(9)
      await shot(page, 'workshop-day-05-ready.png')
    })

    await test.step('6 collected', async () => {
      await page.getByRole('button', { name: 'Mark as Collected' }).click()
      await status('Collected')
      await expect(page.getByTestId('locked-note')).toBeVisible()
      const repair = await (await request.get(`/api/repairs/${repairId}`)).json()
      expect(repair.history.map((h: { to: string }) => h.to)).toEqual(['diagnosed', 'in_repair', 'ready', 'collected'])
      await shot(page, 'workshop-day-06-collected.png')
    })

    expect(shots).toEqual([
      'workshop-day-01-check-in.png', 'workshop-day-02-plan.png', 'workshop-day-03-part-and-labour.png',
      'workshop-day-04-quote-approved.png', 'workshop-day-05-ready.png', 'workshop-day-06-collected.png',
    ])
  } finally {
    await request.delete(`/api/parts/${part.id}`).catch(() => undefined)
  }
})

test('the README Walkthrough section shows the six committed screenshots', async ({ page }, info) => {
  const root = path.join(__dirname, '..')
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
  const section = /^## Walkthrough\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? ''
  expect(section).not.toBe('')
  const files = [...section.matchAll(/!\[[^\]]*\]\((docs\/screenshots\/[^)]+)\)/g)].map((m) => m[1])
  expect(files.map((f) => path.basename(f))).toEqual([
    'workshop-day-01-check-in.png', 'workshop-day-02-plan.png', 'workshop-day-03-part-and-labour.png',
    'workshop-day-04-quote-approved.png', 'workshop-day-05-ready.png', 'workshop-day-06-collected.png',
  ])
  const imgs = files.map((f) => {
    const buf = fs.readFileSync(path.join(root, f)) // throws when the file is missing
    expect(buf.length).toBeGreaterThan(0)
    return `<img style="width:300px;margin:4px" src="data:image/png;base64,${buf.toString('base64')}">`
  })
  await page.setContent(`<h1>Walkthrough</h1>${imgs.join('')}`)
  await expect.poll(() => page.$$eval('img', (l) => l.every((i) => (i as HTMLImageElement).naturalWidth > 0))).toBe(true)
  const file = path.join(shotDir(), 'readme-walkthrough.png')
  await page.screenshot({ path: file, fullPage: true })
  await info.attach('readme-walkthrough.png', { path: file, contentType: 'image/png' })
})
