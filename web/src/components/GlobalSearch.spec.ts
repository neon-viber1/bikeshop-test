import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import GlobalSearch from './GlobalSearch.vue'
import { makeRouter } from '../router'

const anna = { id: 'c1', name: 'Anna Kowalski', phone: '+31 6 5550 0100', email: 'a@x.com' }
const result = {
  customers: [anna],
  bikes: [{ id: 'b1', brand: 'Gazelle', model: 'Ultimate', frameNumber: 'FR-01001', type: 'city', customer: anna }],
  repairs: [{
    id: 'r1', number: 'R-0001', bikeId: 'b1', description: 'Replace rear tyre', status: 'received',
    mechanicId: '', createdAt: '', updatedAt: '',
    bike: { id: 'b1', brand: 'Gazelle', model: 'Ultimate', frameNumber: 'FR-01001', type: 'city' }, customer: anna,
  }],
  customersTotal: 1, bikesTotal: 1, repairsTotal: 1,
}
const empty = { customers: [], bikes: [], repairs: [], customersTotal: 0, bikesTotal: 0, repairsTotal: 0 }

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

async function setup() {
  const router = makeRouter(createMemoryHistory())
  router.push('/')
  await router.isReady()
  const w = mount(GlobalSearch, { attachTo: document.body, global: { plugins: [router] } })
  return { w, router, input: w.get('input') }
}

async function type(w: ReturnType<typeof mount>, v: string) {
  await w.get('input').setValue(v)
  vi.advanceTimersByTime(200)
  await flushPromises()
}

describe('GlobalSearch', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock = vi.fn(async () => ok(result))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = '' })

  it('sends no request for fewer than 2 characters', async () => {
    const { w } = await setup()
    await type(w, 'a')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(w.find('[role=listbox]').exists()).toBe(false)
  })

  it('debounces and shows grouped results with context', async () => {
    const { w } = await setup()
    await w.get('input').setValue('an')
    await w.get('input').setValue('ann')
    expect(fetchMock).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/search?q=ann')
    const groups = w.findAll('.gs-group').map((g) => g.text())
    expect(groups).toEqual(['Repairs', 'Bikes', 'Customers'])
    expect(w.findAll('[role=option]')[0].text()).toContain('R-0001')
    expect(w.findAll('[role=option]')[0].text()).toContain('Replace rear tyre · Received · Gazelle Ultimate · Anna Kowalski')
  })

  it('ignores a late answer to an earlier query', async () => {
    const resolvers: Array<(v: unknown) => void> = []
    fetchMock.mockImplementation(() => new Promise((res) => resolvers.push(res)))
    const { w } = await setup()
    await type(w, 'slow')
    await type(w, 'fast')
    resolvers[1](ok(empty))
    await flushPromises()
    resolvers[0](ok(result))
    await flushPromises()
    expect(w.text()).toContain('No results for “fast”')
    expect(w.find('[role=option]').exists()).toBe(false)
  })

  it('moves with arrows, opens with Enter and clears the box', async () => {
    const { w, router } = await setup()
    await type(w, 'anna')
    const input = w.get('input')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'ArrowDown' })
    const opts = w.findAll('[role=option]')
    expect(input.attributes('aria-activedescendant')).toBe(opts[1].attributes('id'))
    await input.trigger('keydown', { key: 'ArrowUp' })
    expect(input.attributes('aria-activedescendant')).toBe(opts[0].attributes('id'))
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/customers?q=FR-01001')
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(w.find('[role=listbox]').exists()).toBe(false)
  })

  it('Enter without an active option opens the first result (a repair)', async () => {
    const { w, router } = await setup()
    await type(w, 'anna')
    await w.get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/repairs/r1')
  })

  it('opens a customer by click', async () => {
    const { w, router } = await setup()
    await type(w, 'anna')
    await w.findAll('[role=option]')[2].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/customers?q=Anna+Kowalski&customerId=c1')
  })

  it('Escape clears and closes', async () => {
    const { w } = await setup()
    await type(w, 'anna')
    await w.get('input').trigger('keydown', { key: 'Escape' })
    expect((w.get('input').element as HTMLInputElement).value).toBe('')
    expect(w.find('[role=listbox]').exists()).toBe(false)
  })

  it('"/" focuses the box unless typing in another field', async () => {
    const { w } = await setup()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(w.get('input').element)
    ;(w.get('input').element as HTMLInputElement).blur()
    const other = document.createElement('input')
    document.body.appendChild(other)
    other.focus()
    other.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    expect(document.activeElement).toBe(other)
  })

  it('shows loading, no-results and error with a working Retry', async () => {
    let resolve!: (v: unknown) => void
    fetchMock.mockImplementationOnce(() => new Promise((r) => (resolve = r)))
    const { w } = await setup()
    await type(w, 'zz')
    expect(w.get('[role=status]').text()).toBe('Loading…')
    resolve(ok(empty))
    await flushPromises()
    expect(w.get('[role=status]').text()).toBe('No results for “zz”')

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
    await type(w, 'zzz')
    expect(w.get('[role=alert]').text()).toContain('Retry')
    await w.get('[role=alert] button').trigger('click')
    await flushPromises()
    expect(w.findAll('[role=option]').length).toBe(3)
  })
})
