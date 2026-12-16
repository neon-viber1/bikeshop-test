import { test, expect } from '@playwright/test'

for (const base of ['http://localhost:3001', 'http://localhost:5173']) {
  test(`GET ${base}/api/health`, async ({ request }) => {
    const res = await request.get(`${base}/api/health`)
    expect(res.status()).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })
}
