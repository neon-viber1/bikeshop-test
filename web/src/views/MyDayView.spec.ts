import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import MyDayView from './MyDayView.vue'
import { makeRouter } from '../router'

const mechanics = [{ id: 'mech-1', name: 'Ann' }, { id: 'mech-2', name: 'Bo' }]
const rep = (n: number, status: string, createdAt = `2026-01-0${n}T10:00:00Z`, mechanicId = 'mech-1') =>
  ({ id: 'r' + n, number: `R-000${n}`, bikeId: 'b1', description: 'Problem ' + n, status, mechanicId, createdAt })
const res = (b: unknown, status = 200, headers: Record<string, string> = {}) =>
  Promise.resolve(new Response(JSON.stringify(b), { status, headers }))

function api(list: unknown[], extra: (url: string, init?: RequestInit) => Promise<Response> | undefined = () => undefined) {
  return vi.fn((url: string, init?: RequestInit) => {
    const x = extra(url, init)
    if (x) return x
    if (url.startsWith('/api/mechanics')) return res(mechanics)
    if (url.startsWith('/api/bikes/')) return res({ brand: 'Gazelle', model: 'Ultimate' })
    if (url.startsWith('/api/repairs?')) return res(list)
    return res({}, 404)
  })
}

async function mountAt(path = '/my-day') {
  const router = makeRouter(createMemoryHistory())
  router.push(path)
  await router.isReady()
  const w = mount(MyDayView, { global: { plugins: [router] } })
  await flushPromises()
  return w
}

describe('MyDayView', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('orders cards and maps every status to its next-step label', async () => {
    const list = [rep(1, 'ready'), rep(2, 'waiting_for_parts'), rep(3, 'received'), rep(4, 'diagnosed'), rep(5, 'in_repair'), rep(6, 'received', '2025-12-01T10:00:00Z')]
    vi.stubGlobal('fetch', api(list))
    const w = await mountAt()
    const cards = w.findAll('[data-testid=my-day-card]')
    expect(cards.map((c) => c.find('a').text())).toEqual(['R-0005', 'R-0004', 'R-0006', 'R-0003', 'R-0002', 'R-0001'])
    expect(cards.map((c) => c.get('button').text())).toEqual([
      'Mark as Ready', 'Mark as In repair', 'Mark as Diagnosed', 'Mark as Diagnosed', 'Mark as In repair', 'Mark as Collected',
    ])
    expect(w.get('[data-testid=count]').text()).toBe('6 repairs')
    expect(cards[0].text()).toContain('Gazelle Ultimate')
  })

  it('shows the empty state', async () => {
    vi.stubGlobal('fetch', api([]))
    const w = await mountAt()
    expect(w.text()).toContain('Nothing to do today')
  })

  it('sends the fresh ETag as If-Match and announces the move', async () => {
    let status = 'diagnosed'
    const f = api([rep(1, 'diagnosed')], (url, init) => {
      if (url === '/api/repairs/r1/status') { status = 'in_repair'; return res({ ...rep(1, 'in_repair') }) }
      if (url === '/api/repairs/r1') return res({ ...rep(1, status) }, 200, { ETag: '"v7"' })
    })
    vi.stubGlobal('fetch', f)
    const w = await mountAt()
    await w.get('[data-testid=next-step]').trigger('click')
    await flushPromises()
    const patch = f.mock.calls.find((c) => c[0] === '/api/repairs/r1/status')!
    expect((patch[1]!.headers as Record<string, string>)['If-Match']).toBe('"v7"')
    expect(JSON.parse(patch[1]!.body as string)).toEqual({ status: 'in_repair' })
    expect(w.get('[aria-live=polite]').text()).toBe('R-0001 is now In repair')
    expect(w.get('[data-testid=next-step]').text()).toBe('Mark as Ready')
  })

  it('on 412 shows the conflict notice and the repair from the response', async () => {
    const f = api([rep(1, 'diagnosed')], (url) => {
      if (url === '/api/repairs/r1/status') return res({ ...rep(1, 'waiting_for_parts'), history: [] }, 412)
      if (url === '/api/repairs/r1') return res(rep(1, 'diagnosed'), 200, { ETag: '"v1"' })
    })
    vi.stubGlobal('fetch', f)
    const w = await mountAt()
    await w.get('[data-testid=next-step]').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toBe('This repair was changed by someone else. Your change was not saved.')
    expect(w.get('[data-testid=status]').text()).toBe('Waiting for parts')
  })

  it('on a stale card applies the server state without a PATCH', async () => {
    const f = api([rep(1, 'diagnosed')], (url) => {
      if (url === '/api/repairs/r1') return res(rep(1, 'in_repair'), 200, { ETag: '"v2"' })
    })
    vi.stubGlobal('fetch', f)
    const w = await mountAt()
    await w.get('[data-testid=next-step]').trigger('click')
    await flushPromises()
    expect(f.mock.calls.some((c) => c[0] === '/api/repairs/r1/status')).toBe(false)
    expect(w.get('[data-testid=status]').text()).toBe('In repair')
    expect(w.get('[role=alert]').text()).toContain('changed by someone else')
  })

  it('on 409 keeps the card unchanged and shows the API error', async () => {
    const f = api([rep(1, 'diagnosed')], (url) => {
      if (url === '/api/repairs/r1/status') return res({ error: 'needs an approved quote', field: 'status' }, 409)
      if (url === '/api/repairs/r1') return res(rep(1, 'diagnosed'), 200, { ETag: '"v1"' })
    })
    vi.stubGlobal('fetch', f)
    const w = await mountAt()
    await w.get('[data-testid=next-step]').trigger('click')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toContain('needs an approved quote')
    expect(w.get('[data-testid=status]').text()).toBe('Diagnosed')
  })

  it('ignores a late response for an earlier mechanic', async () => {
    let release: (r: Response) => void = () => {}
    const slow = new Promise<Response>((r) => { release = r })
    const f = api([], (url) => {
      if (url.startsWith('/api/repairs?') && url.includes('mech-1')) return slow
      if (url.startsWith('/api/repairs?') && url.includes('mech-2')) return res([rep(2, 'received', undefined, 'mech-2')])
    })
    vi.stubGlobal('fetch', f)
    const router = makeRouter(createMemoryHistory())
    router.push('/my-day')
    await router.isReady()
    const w = mount(MyDayView, { global: { plugins: [router] } })
    await flushPromises()
    await w.get('select').setValue('mech-2')
    await flushPromises()
    release(new Response(JSON.stringify([rep(1, 'ready')]), { status: 200 }))
    await flushPromises()
    const nums = w.findAll('[data-testid=my-day-card] a').map((a) => a.text())
    expect(nums).toEqual(['R-0002'])
    expect(localStorage.getItem('myDayMechanic')).toBe('mech-2')
  })

  it('the URL mechanic wins over the stored one', async () => {
    localStorage.setItem('myDayMechanic', 'mech-1')
    vi.stubGlobal('fetch', api([]))
    const w = await mountAt('/my-day?mechanic=mech-2')
    expect((w.get('select').element as HTMLSelectElement).value).toBe('mech-2')
  })
})
