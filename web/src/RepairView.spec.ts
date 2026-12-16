import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from './App.vue'
import { makeRouter } from './router'

const now = '2026-01-01T10:00:00Z'
const repair = (status: string, history: any[] = []) => ({
  id: 'r1', number: 'R-0001', bikeId: 'b1', description: 'Squeaky brakes', status,
  mechanicId: 'mech-1', createdAt: now, updatedAt: now, history,
  parts: [] as any[], labour: { minutes: 0, rateCents: 6000, totalCents: 0 },
  totals: { partsCents: 0, labourCents: 0, totalCents: 0 },
})
const bike = {
  id: 'b1', brand: 'Trek', model: 'Domane', frameNumber: 'F1', type: 'road',
  customer: { id: 'c1', name: 'Ann', phone: '061', email: '' },
}
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

const stock = [{ id: 'part-1', sku: 'BP-1', name: 'Brake pad', priceCents: 1250, stock: 5, minimumStock: 1 }]

async function open(handler: (url: string, init?: RequestInit) => Promise<Response>, partsFail = false) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) =>
    url === '/api/parts' ? (partsFail ? json({ error: 'parts down' }, 500) : json(stock)) : handler(url, init)))
  const router = makeRouter(createMemoryHistory())
  router.push('/repairs/r1')
  await router.isReady()
  const w = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return w
}

afterEach(() => vi.unstubAllGlobals())

describe('RepairView urgent', () => {
  it('shows the urgent flag and toggles it with If-Match', async () => {
    let urgent = false
    const calls: any[] = []
    const w = await open((url, init) => {
      if (url.endsWith('/mechanics')) return json([{ id: 'mech-1', name: 'Mo' }])
      if (url.includes('/bikes/')) return json(bike)
      if (url === '/api/repairs/r1/urgent') {
        calls.push([init?.method, JSON.parse(String(init?.body)), (init?.headers as any)['If-Match']])
        urgent = true
        return json({ ...repair('received'), urgent })
      }
      return Promise.resolve(new Response(JSON.stringify({ ...repair('received'), urgent }), { status: 200, headers: { ETag: '"2"' } }))
    })
    expect(w.get('[data-testid="urgent"]').text()).toContain('No')
    await w.get('[data-testid="urgent-toggle"]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['PATCH', { urgent: true }, '"2"']])
    expect(w.get('[data-testid="urgent-badge"]').text()).toContain('Urgent')
    expect(w.get('[data-testid="urgent-toggle"]').text()).toBe('Make not urgent')
  })
})

describe('RepairView', () => {
  it('shows the loaded repair', async () => {
    const w = await open((url) =>
      url.endsWith('/mechanics') ? json([{ id: 'mech-1', name: 'Mo' }])
        : url.includes('/bikes/') ? json(bike) : json(repair('received')))
    const t = w.text()
    expect(t).toContain('R-0001')
    expect(t).toContain('Squeaky brakes')
    expect(t).toContain('Trek Domane')
    expect(t).toContain('Mo')
    expect(t).toContain('No changes yet')
    const buttons = w.findAll('.actions button').map((b) => b.text())
    expect(buttons).toEqual(['Mark as Diagnosed', 'Cancel repair'])
  })

  it('shows not found with a link to the workshop', async () => {
    const w = await open(() => json({ error: 'nope' }, 404))
    expect(w.text()).toContain('Repair not found')
    expect(w.find('a[href="/workshop"]').exists()).toBe(true)
  })

  it('shows an error and retries', async () => {
    let fail = true
    const w = await open((url) => {
      if (fail) { fail = false; return json({ error: 'boom' }, 500) }
      return url.endsWith('/mechanics') ? json([]) : url.includes('/bikes/') ? json(bike) : json(repair('collected'))
    })
    expect(w.text()).toContain('boom')
    await w.get('main button').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('No further actions')
  })

  it('shows the 409 error and refreshes the actions', async () => {
    let status = 'received'
    const w = await open((url, init) => {
      if (init?.method === 'PATCH') {
        status = 'diagnosed'
        return json({ error: 'cannot change', field: 'status', allowed: ['in_repair'] }, 409)
      }
      return url.endsWith('/mechanics') ? json([]) : url.includes('/bikes/') ? json(bike) : json(repair(status))
    })
    await w.findAll('.actions button')[0].trigger('click')
    await flushPromises()
    expect(w.text()).toContain('cannot change')
    expect(w.findAll('.actions button').map((b) => b.text())).toContain('Mark as In repair')
  })

  describe('parts and labour', () => {
    const withLines = (status: string) => ({
      ...repair(status),
      parts: [{ id: 'line-1', partId: 'part-1', sku: 'BP-1', name: 'Brake pad', unitPriceCents: 1250, quantity: 2, lineTotalCents: 2500 }],
      labour: { minutes: 45, rateCents: 6000, totalCents: 4500 },
      totals: { partsCents: 2500, labourCents: 4500, totalCents: 7000 },
    })
    const route = (rep: unknown) => (url: string) =>
      url.endsWith('/mechanics') ? json([]) : url.includes('/bikes/') ? json(bike) : json(rep)

    it('renders lines and the running total in euros', async () => {
      const w = await open(route(withLines('in_repair')))
      const row = w.get('[data-testid="part-row"]')
      expect(row.text()).toContain('Brake pad')
      expect(row.text()).toContain('€12.50')
      expect(row.text()).toContain('€25.00')
      expect((w.get('[data-testid="part-qty-input"]').element as HTMLInputElement).value).toBe('2')
      expect(w.get('[data-testid="labour-total"]').text()).toBe('€45.00')
      expect(w.get('[data-testid="running-total"]').text()).toBe('€70.00')
      expect(w.findAll('[data-testid="labour-minutes"] option').length).toBe(33)
    })

    it.each(['cancelled', 'collected'])('has no edit controls on a %s repair', async (status) => {
      const w = await open(route(withLines(status)))
      expect(w.text()).toContain('parts and labour can no longer be changed')
      for (const t of ['part-qty-input', 'part-select', 'add-part', 'labour-minutes']) {
        expect(w.find(`[data-testid="${t}"]`).exists()).toBe(false)
      }
      expect(w.text()).not.toContain('Remove')
      expect(w.get('[data-testid="part-row"]').text()).toContain('Brake pad')
      expect(w.get('[data-testid="running-total"]').text()).toBe('€70.00')
    })

    it('still shows the repair when the parts list fails to load', async () => {
      const w = await open(route(withLines('in_repair')), true)
      expect(w.text()).toContain('R-0001')
      expect(w.text()).toContain('Mark as')
      expect(w.get('[data-testid="part-row"]').text()).toContain('Brake pad')
      expect(w.get('[data-testid="parts-list-error"]').text()).toContain('parts down')
      expect(w.find('[data-testid="loading-error"]').exists()).toBe(false)
    })

    it('shows the 409 stock message and keeps the lines', async () => {
      const w = await open((url, init) => {
        if (init?.method === 'POST') return json({ error: 'not enough stock for Brake pad: 5 available', field: 'quantity' }, 409)
        return route(repair('received'))(url)
      })
      await w.get('[data-testid="add-part"]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid="parts-error"]').text()).toBe('not enough stock for Brake pad: 5 available')
      expect(w.find('[data-testid="parts-table"]').exists()).toBe(false)
    })
  })
})

describe('RepairView quote', () => {
  const quote = (over: Record<string, unknown> = {}) => ({
    id: 'q1', repairId: 'r1', code: 'abc', status: 'pending', remark: '', lines: [], labourMinutes: 0,
    partsCents: 10000, labourCents: 0, subtotalCents: 10000, vatCents: 2100, totalCents: 12100,
    createdAt: now, decidedAt: null, path: '/quote/abc', current: true, valid: false, ...over,
  })
  const route = (rep: unknown) => (url: string) =>
    url.endsWith('/mechanics') ? json([]) : url.includes('/bikes/') ? json(bike) : json(rep)

  it('offers to create a quote and posts it', async () => {
    let created = false
    const w = await open((url, init) => {
      if (init?.method === 'POST' && url.endsWith('/quote')) { created = true; return json(quote(), 201) }
      return route({ ...repair('diagnosed'), quote: created ? quote() : null })(url)
    })
    expect(w.text()).toContain('No quote yet')
    await w.get('[data-testid="create-quote"]').trigger('click')
    await flushPromises()
    expect(created).toBe(true)
    expect(w.get('[data-testid="quote-total"]').text()).toBe('€121.00')
    expect(w.get('[data-testid="quote-vat"]').text()).toBe('€21.00')
    expect(w.get('[data-testid="quote-status"]').text()).toContain('pending')
    expect(w.get('[data-testid="quote-link"]').attributes('href')).toBe('/quote/abc')
  })

  it.each([
    ['approved', { status: 'approved', valid: true }, 'approved'],
    ['declined', { status: 'declined' }, 'declined'],
    ['outdated', { status: 'approved', current: false }, 'outdated'],
  ])('shows a %s quote', async (_n, over, text) => {
    const w = await open(route({ ...repair('diagnosed'), quote: quote(over) }))
    expect(w.get('[data-testid="quote-status"]').text()).toContain(text)
  })

  it('shows the refusal when the API requires approval', async () => {
    const w = await open((url, init) => {
      if (init?.method === 'PATCH') {
        return json({ error: 'quote approval required for repairs above 100.00 euro incl. VAT', field: 'status' }, 409)
      }
      return route(repair('diagnosed'))(url)
    })
    await w.findAll('.actions button').find((b) => b.text() === 'Mark as In repair')!.trigger('click')
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('quote approval required')
    expect(w.get('[data-testid="status"]').text()).toContain('Diagnosed')
  })
})
