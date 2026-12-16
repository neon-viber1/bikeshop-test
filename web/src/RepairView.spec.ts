import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from './App.vue'
import { makeRouter } from './router'

const now = '2026-01-01T10:00:00Z'
const repair = (status: string, history: any[] = []) => ({
  id: 'r1', number: 'R-0001', bikeId: 'b1', description: 'Squeaky brakes', status,
  mechanicId: 'mech-1', createdAt: now, updatedAt: now, history,
})
const bike = {
  id: 'b1', brand: 'Trek', model: 'Domane', frameNumber: 'F1', type: 'road',
  customer: { id: 'c1', name: 'Ann', phone: '061', email: '' },
}
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

async function open(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(handler))
  const router = makeRouter(createMemoryHistory())
  router.push('/repairs/r1')
  await router.isReady()
  const w = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return w
}

afterEach(() => vi.unstubAllGlobals())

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
    const buttons = w.findAll('button').map((b) => b.text())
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
    await w.get('button').trigger('click')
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
    await w.findAll('button')[0].trigger('click')
    await flushPromises()
    expect(w.text()).toContain('cannot change')
    expect(w.findAll('button').map((b) => b.text())).toContain('Mark as In repair')
  })
})
