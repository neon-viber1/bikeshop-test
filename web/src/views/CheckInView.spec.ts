import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import CheckInView from './CheckInView.vue'

type Handler = (url: string, init?: RequestInit) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>

const customers = [{ id: 'c1', name: 'Anna Kowalski', phone: '+31 6 5550 0100', email: 'a@example.com' }]
const bikes = [{ id: 'b1', customerId: 'c1', brand: 'Gazelle', model: 'Ultimate', frameNumber: 'FR-1', type: 'city' }]
let calls: { url: string; method: string }[]

function install(extra: Handler) {
  calls = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method || 'GET' })
    let r = await extra(url, init)
    if (!r) {
      if (url.startsWith('/api/customers') && !init?.method) r = { body: customers }
      else if (url.startsWith('/api/bikes') && !init?.method) r = { body: { items: bikes, total: 1, page: 1, pageSize: 100 } }
      else if (url.startsWith('/api/mechanics')) r = { body: [{ id: 'mech-1', name: 'Sam Visser' }] }
      else if (url.startsWith('/api/repairs') && !init?.method) r = { body: [] }
      else r = { status: 500, body: { error: 'unexpected ' + url } }
    }
    const status = r.status ?? 200
    return { ok: status < 400, status, json: async () => r.body } as Response
  })
}

const mountView = async () => {
  const w = mount(CheckInView, { attachTo: document.body })
  await flushPromises()
  return w
}
const count = (m: string, p: string) => calls.filter((c) => c.method === m && c.url.startsWith(p)).length

beforeEach(() => document.body.replaceChildren())
afterEach(() => vi.unstubAllGlobals())

describe('CheckInView', () => {
  it('warns about a duplicate customer and offers the existing one', async () => {
    install(() => undefined as never)
    const w = await mountView()
    await w.findAll('button').find((b) => b.text() === 'New customer')!.trigger('click')
    await w.get('#cust-phone').setValue('+31 6 5550 0100')
    expect(w.text()).toContain('A customer with this phone or email already exists')
    await w.findAll('button').find((b) => b.text() === 'Use existing customer')!.trigger('click')
    expect(w.get('[data-testid="selected-customer"]').text()).toContain('Anna Kowalski')
  })

  it('warns when the bike has an open repair and requires the tick', async () => {
    install((url, init) => {
      if (url.startsWith('/api/repairs?') && !init?.method) return { body: [{ id: 'r1', number: 'R-0007' }] }
      return undefined as never
    })
    const w = await mountView()
    await w.get('#find-customer').setValue('anna')
    await w.find('ul[aria-label="Matching customers"] button').trigger('click')
    await w.find('input[type=radio]').setValue(true)
    await flushPromises()
    expect(w.text()).toContain('This bike already has an open repair (R-0007)')
    await w.get('#repair-description').setValue('Flat tyre')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(count('POST', '/api/repairs')).toBe(0)
    expect(w.text()).toContain('Tick the box')
  })

  it('disables the button while in flight and creates one repair on double submit', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    install(async (url, init) => {
      if (url === '/api/repairs' && init?.method === 'POST') {
        await gate
        return { status: 201, body: { id: 'r1', number: 'R-0001', status: 'received' } }
      }
      return undefined as never
    })
    const w = await mountView()
    await w.get('#find-customer').setValue('anna')
    await w.find('ul[aria-label="Matching customers"] button').trigger('click')
    await w.find('input[type=radio]').setValue(true)
    await w.get('#repair-description').setValue('Brakes')
    await w.get('form').trigger('submit')
    await w.get('form').trigger('submit')
    await flushPromises()
    const btn = w.get('button[type=submit]')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(btn.attributes('aria-busy')).toBe('true')
    release()
    await flushPromises()
    expect(count('POST', '/api/repairs')).toBe(1)
    expect(w.text()).toContain('Repair R-0001 registered')
  })

  it('does not recreate the customer or bike when retrying after a repair failure', async () => {
    let repairAttempts = 0
    install((url, init) => {
      if (url === '/api/customers' && init?.method === 'POST') return { status: 201, body: { id: 'c9', name: 'New Person', phone: '999', email: '' } }
      if (url === '/api/bikes' && init?.method === 'POST') return { status: 201, body: { id: 'b9', customerId: 'c9', brand: 'B', model: 'M', frameNumber: 'F9', type: 'city' } }
      if (url === '/api/repairs' && init?.method === 'POST') {
        return ++repairAttempts === 1
          ? { status: 500, body: { error: 'boom' } }
          : { status: 201, body: { id: 'r1', number: 'R-0002', status: 'received' } }
      }
      return undefined as never
    })
    const w = await mountView()
    await w.findAll('button').find((b) => b.text() === 'New customer')!.trigger('click')
    await w.get('#cust-name').setValue('New Person')
    await w.get('#cust-phone').setValue('999')
    await w.get('#bike-brand').setValue('B')
    await w.get('#bike-model').setValue('M')
    await w.get('#bike-frame').setValue('F9')
    await w.get('#bike-type').setValue('city')
    await w.get('#repair-description').setValue('Service')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.text()).toContain('boom')
    await w.findAll('button').find((b) => b.text() === 'Retry')!.trigger('click')
    await flushPromises()
    expect(count('POST', '/api/customers')).toBe(1)
    expect(count('POST', '/api/bikes')).toBe(1)
    expect(count('POST', '/api/repairs')).toBe(2)
    expect(w.text()).toContain('Repair R-0002 registered')
  })
})
