import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import CustomersView from './CustomersView.vue'
import { makeRouter } from '../router'

const customers = [{ id: 'c1', name: 'Anna', phone: '111' }]
const bike = (n: number) => ({ id: 'b' + n, customerId: 'c1', brand: 'B' + n, model: 'M', frameNumber: 'F' + n, type: 'city' })
const pageOf = (n: number, total = n) => ({ items: Array.from({ length: n }, (_, i) => bike(i)), total, page: 1, pageSize: 20 })
const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status }))

async function mountAt(path: string) {
  const router = makeRouter(createMemoryHistory())
  router.push(path)
  await router.isReady()
  const w = mount(CustomersView, { global: { plugins: [router] } })
  await flushPromises()
  return { w, router }
}

describe('CustomersView', () => {
  beforeEach(() => vi.useRealTimers())
  afterEach(() => vi.unstubAllGlobals())

  it('renders rows, range, sort state and button states', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.includes('/api/customers') ? json(customers) : json(pageOf(20, 25)))))
    const { w } = await mountAt('/customers?sort=-brand')
    expect(w.findAll('tbody tr')).toHaveLength(20)
    expect(w.get('[data-testid=range]').text()).toBe('1-20 of 25')
    expect(w.findAll('th')[2].attributes('aria-sort')).toBe('descending')
    expect(w.findAll('th')[0].attributes('aria-sort')).toBe('none')
    const [prev, next] = w.findAll('.pager button')
    expect(prev.attributes('disabled')).toBeDefined()
    expect(next.attributes('disabled')).toBeUndefined()
  })

  it('lists a matching customer who has no bikes', async () => {
    const all = [...customers, { id: 'c2', name: 'Nobike Ned', phone: '+31 6 5559 9999', email: 'ned@x.example' }]
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.includes('/api/customers') ? json(all) : json(pageOf(0)))))
    const { w } = await mountAt('/customers?q=Nobike%20Ned')
    const m = w.findAll('[data-testid=matching-customer]')
    expect(m).toHaveLength(1)
    expect(m[0].text()).toContain('+31 6 5559 9999')
    expect(w.text()).toContain('No bikes found')
  })

  it('scopes the list to the chosen customer when two names overlap', async () => {
    const all = [customers[0], { id: 'c2', name: 'Anna Jones', phone: '222' }]
    const fetchMock = vi.fn((url: string) => (url.includes('/api/customers') ? json(all) : json(pageOf(1))))
    vi.stubGlobal('fetch', fetchMock)
    const { w } = await mountAt('/customers?q=Anna&customerId=c1')
    const m = w.findAll('[data-testid=matching-customer]')
    expect(m).toHaveLength(1)
    expect(m[0].text()).toContain('Anna')
    expect(m[0].text()).not.toContain('Jones')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('customerId=c1'))).toBe(true)
  })

  it('shows an error with Retry that recovers', async () => {
    let fail = true
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('/api/customers')) return json(customers)
      return fail ? json({ error: 'x' }, 500) : json(pageOf(2))
    }))
    const { w } = await mountAt('/customers')
    expect(w.get('[role=alert]').text()).toContain('Retry')
    fail = false
    await w.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(w.findAll('tbody tr')).toHaveLength(2)
  })

  it('ignores a late response for an earlier query', async () => {
    const resolvers: Record<string, (r: Response) => void> = {}
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('/api/customers')) return json(customers)
      const q = new URL(url, 'http://x').searchParams.get('q') ?? ''
      return new Promise<Response>((res) => { resolvers[q] = res })
    }))
    const { w, router } = await mountAt('/customers?q=slow')
    await router.push('/customers?q=fast')
    await flushPromises()
    resolvers['fast'](new Response(JSON.stringify(pageOf(1)), { status: 200 }))
    await flushPromises()
    resolvers['slow'](new Response(JSON.stringify(pageOf(5)), { status: 200 }))
    await flushPromises()
    expect(w.findAll('tbody tr')).toHaveLength(1)
  })
})
