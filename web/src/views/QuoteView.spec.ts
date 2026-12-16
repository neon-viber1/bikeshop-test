import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { makeRouter } from '../router'

const quote = (over: Record<string, unknown> = {}) => ({
  number: 'R-0001', description: 'Chain skips', bike: 'Gazelle Ultimate',
  lines: [{ name: 'Chain', quantity: 2, unitPriceCents: 2500, lineTotalCents: 5000 }],
  labourMinutes: 15, partsCents: 5000, labourCents: 1500, subtotalCents: 6500, vatCents: 1365, totalCents: 7865,
  status: 'pending', remark: '', current: true, open: true, ...over,
})
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

async function open(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => (url === '/api/parts' ? json([]) : handler(url, init)))
  vi.stubGlobal('fetch', fetchMock)
  const router = makeRouter(createMemoryHistory())
  router.push('/quote/abc')
  await router.isReady()
  const w = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return { w, fetchMock }
}

afterEach(() => vi.unstubAllGlobals())

describe('QuoteView', () => {
  it('shows lines, VAT and total without the workshop navigation', async () => {
    const { w } = await open(() => json(quote()))
    expect(w.text()).toContain('Chain')
    expect(w.get('[data-testid="quote-subtotal"]').text()).toBe('€65.00')
    expect(w.get('[data-testid="quote-vat"]').text()).toBe('€13.65')
    expect(w.get('[data-testid="quote-total"]').text()).toBe('€78.65')
    expect(w.find('nav').exists()).toBe(false)
  })

  it.each([['approve', 'approve-quote', 'approved', 'Approved'], ['decline', 'decline-quote', 'declined', 'Declined']])(
    'sends %s with the remark and shows the outcome', async (decision, testid, status, heading) => {
      const { w, fetchMock } = await open((url, init) =>
        init?.method === 'POST' ? json(quote({ status, remark: 'fine', open: false })) : json(quote()))
      await w.get('[data-testid="quote-remark"]').setValue('fine')
      await w.get(`[data-testid="${testid}"]`).trigger('click')
      await flushPromises()
      const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
      expect(call[0]).toBe('/api/quotes/abc/decision')
      expect(JSON.parse(String(call[1]!.body))).toEqual({ decision, remark: 'fine' })
      expect(w.get('[data-testid="quote-outcome"]').text()).toContain(heading)
      expect(w.find('[data-testid="approve-quote"]').exists()).toBe(false)
    })

  it('allows an empty remark', async () => {
    const { w, fetchMock } = await open((url, init) => (init?.method === 'POST' ? json(quote({ status: 'approved', open: false })) : json(quote())))
    await w.get('[data-testid="approve-quote"]').trigger('click')
    await flushPromises()
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!
    expect(JSON.parse(String(call[1]!.body))).toEqual({ decision: 'approve', remark: '' })
  })

  it('shows Quote not found for an unknown code', async () => {
    const { w } = await open(() => json({ error: 'not found' }, 404))
    expect(w.text()).toContain('Quote not found')
  })

  it('shows an outdated quote without buttons', async () => {
    const { w } = await open(() => json(quote({ current: false, open: false })))
    expect(w.find('[data-testid="quote-outdated"]').exists()).toBe(true)
    expect(w.find('[data-testid="approve-quote"]').exists()).toBe(false)
  })

  it('shows the API error when the decision is refused', async () => {
    const { w } = await open((url, init) => (init?.method === 'POST' ? json({ error: 'this quote has already been decided' }, 409) : json(quote())))
    await w.get('[data-testid="decline-quote"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="quote-error"]').text()).toContain('already been decided')
  })
})
