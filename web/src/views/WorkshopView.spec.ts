import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import WorkshopView from './WorkshopView.vue'

const repairs = [
  { id: 'r1', number: 'R-0001', bikeId: 'b1', status: 'received', mechanicId: 'm1' },
  { id: 'r2', number: 'R-0002', bikeId: 'b2', status: 'diagnosed', mechanicId: '' },
  { id: 'r3', number: 'R-0003', bikeId: 'b1', status: 'ready', mechanicId: 'm2' },
]
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

let patch: (url: string) => Promise<Response>
let urls: string[]
let patchHeaders: Record<string, string> = {}
let etagOf = (id: string) => `${id}-v1`

beforeEach(() => {
  urls = []
  patch = () => json({ ...repairs[0], status: 'diagnosed' })
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    urls.push(`${init?.method ?? 'GET'} ${url}`)
    if (init?.method === 'PATCH') { patchHeaders = (init.headers ?? {}) as Record<string, string>; return patch(url) }
    const one = /^\/api\/repairs\/(r\d)$/.exec(url)
    if (one) return Promise.resolve(new Response(JSON.stringify(repairs.find((r) => r.id === one[1])), { headers: { ETag: `"${etagOf(one[1])}"` } }))
    if (url.startsWith('/api/repairs')) return json(repairs)
    if (url === '/api/mechanics') return json([{ id: 'm1', name: 'Sam' }, { id: 'm2', name: 'Noor' }])
    if (url.startsWith('/api/bikes')) return json({ items: [
      { id: 'b1', customerId: 'c1', brand: 'Gazelle', model: 'Ultimate' },
      { id: 'b2', customerId: 'c1', brand: 'Trek', model: 'FX' }] })
    if (url === '/api/customers') return json([{ id: 'c1', name: 'Anna' }])
    return json({}, 404)
  })
})
afterEach(() => vi.unstubAllGlobals())

async function mountBoard() {
  const w = mount(WorkshopView, {
    attachTo: document.body,
    global: { plugins: [createRouter({ history: createMemoryHistory(), routes: [{ path: '/repairs/:id', component: { template: '<div />' } }] })] },
  })
  await flushPromises()
  return w
}
const countOf = (w: ReturnType<typeof mount>, s: string) => w.get(`[data-testid="column-${s}"] [data-testid="count"]`).text()

describe('WorkshopView', () => {
  it('sends the ETag read when the board loaded, not a fresh one', async () => {
    const w = await mountBoard()
    etagOf = () => 'changed-later'
    await w.get('[data-testid="card-R-0001"] button:not([disabled])').trigger('click')
    await flushPromises()
    expect(patchHeaders['If-Match']).toBe('"r1-v1"')
    expect(urls.filter((u) => u === 'GET /api/repairs/r1')).toHaveLength(1)
    etagOf = (id: string) => `${id}-v1`
  })

  it.each(['cancelled', 'collected'])('removes the card and says where it went when the repair is now %s (412)', async (status) => {
    patch = () => json({ ...repairs[0], status }, 412)
    const w = await mountBoard()
    await w.get('[data-testid="card-R-0001"] button:not([disabled])').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="card-R-0001"]').exists()).toBe(false)
    expect(w.get('[role="alert"]').text()).toContain(`is now ${status} and is no longer on the board`)
    expect(w.get('[role="status"]').text()).toContain(`is now ${status}`)
  })

  it('moves a card back to where it really is when the repair changed elsewhere (412)', async () => {
    patch = () => json({ ...repairs[0], status: 'in_repair' }, 412)
    const w = await mountBoard()
    await w.get('[data-testid="card-R-0001"] button:not([disabled])').trigger('click')
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('changed by someone else')
    expect(w.get('[data-testid="column-in_repair"]').find('[data-testid="card-R-0001"]').exists()).toBe(true)
  })

  it('requests only board statuses and shows columns with counts', async () => {
    const w = await mountBoard()
    const req = urls.find((u) => u.includes('/api/repairs'))!
    expect(req).not.toContain('collected')
    expect(req).not.toContain('cancelled')
    expect(w.findAll('h2').map((h) => h.text().replace(/\s+\d+$/, ''))).toEqual(
      ['Received', 'Diagnosed', 'Waiting for parts', 'In repair', 'Ready'])
    expect(countOf(w, 'received')).toBe('1')
    expect(countOf(w, 'waiting_for_parts')).toBe('0')
    w.unmount()
  })

  it('shows card details with Unassigned', async () => {
    const w = await mountBoard()
    expect(w.get('[data-testid="card-R-0001"]').text()).toContain('Gazelle Ultimate')
    expect(w.get('[data-testid="card-R-0001"]').text()).toContain('Anna')
    expect(w.get('[data-testid="card-R-0001"]').text()).toContain('Sam')
    expect(w.get('[data-testid="card-R-0002"]').text()).toContain('Unassigned')
    w.unmount()
  })

  it('filters by mechanic', async () => {
    const w = await mountBoard()
    await w.get('select').setValue('unassigned')
    expect(w.findAll('.card').map((c) => c.find('.number').text())).toEqual(['R-0002'])
    expect(countOf(w, 'received')).toBe('0')
    await w.get('select').setValue('m2')
    expect(w.findAll('.card').map((c) => c.find('.number').text())).toEqual(['R-0003'])
    w.unmount()
  })

  it('moves the card at once and announces success', async () => {
    let release!: () => void
    patch = () => new Promise((res) => { release = () => res(new Response(JSON.stringify({ ...repairs[0], status: 'diagnosed' }))) })
    const w = await mountBoard()
    await w.get('button[aria-label="Move R-0001 to Diagnosed"]').trigger('click')
    expect(w.get('[data-testid="column-diagnosed"]').find('[data-testid="card-R-0001"]').exists()).toBe(true)
    release()
    await flushPromises()
    expect(w.get('[role="status"]').text()).toBe('R-0001 moved to Diagnosed')
    w.unmount()
  })

  it('rolls back on 409 and on network failure with a reason', async () => {
    patch = () => json({ error: 'cannot change status from received to diagnosed' }, 409)
    const w = await mountBoard()
    await w.get('button[aria-label="Move R-0001 to Diagnosed"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="column-received"]').find('[data-testid="card-R-0001"]').exists()).toBe(true)
    expect(w.get('[role="alert"]').text()).toContain('cannot change status from received to diagnosed')
    patch = () => Promise.reject(new TypeError('failed'))
    await w.get('button[aria-label="Move R-0001 to Diagnosed"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="column-received"]').find('[data-testid="card-R-0001"]').exists()).toBe(true)
    expect(w.get('[role="alert"]').text()).toContain('could not be reached')
    expect(w.get('[role="status"]').text()).toContain('stayed in Received')
    w.unmount()
  })

  it('offers only allowed moves', async () => {
    const w = await mountBoard()
    expect(w.findAll('[data-testid="card-R-0001"] button').map((b) => b.attributes('aria-label'))).toEqual(['Move R-0001 to Diagnosed'])
    expect(w.findAll('[data-testid="card-R-0003"] button')).toHaveLength(0)
    w.unmount()
  })
})
