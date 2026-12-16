import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from '../App.vue'
import { makeRouter } from '../router'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// week of Monday 2027-01-04: the Saturday is a winter Saturday and closed
function planning(weekStart = '2027-01-04', over: Record<string, any> = {}) {
  const dates = DAYS.map((_, i) => {
    const [y, m, d] = weekStart.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10)
  })
  return {
    weekStart,
    days: dates.map((date, i) => ({ date, weekday: DAYS[i], open: i < 5, closedReason: i < 5 ? '' : 'Closed on Saturdays in winter' })),
    mechanics: ['mech-1', 'mech-2'].map((id) => ({
      id, name: id === 'mech-1' ? 'Mo' : 'Jo',
      days: dates.map((date) => ({ date, plannedHours: 0, overBooked: false, entries: [] as any[] })),
    })),
    ...over,
  }
}
const repairs = [
  { id: 'r1', number: 'R-0001', description: 'Brakes', status: 'received', mechanicId: '', urgent: true },
  { id: 'r2', number: 'R-0002', description: 'Chain', status: 'collected', mechanicId: '' },
]
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

async function open(handler: (url: string, init?: RequestInit) => Promise<Response>, path = '/planning') {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => handler(url, init))
  vi.stubGlobal('fetch', fetchMock)
  const router = makeRouter(createMemoryHistory())
  router.push(path)
  await router.isReady()
  const w = mount(App, { global: { plugins: [router] } })
  await flushPromises()
  return { w, router, fetchMock }
}
const base = (url: string): Promise<Response> | null =>
  url === '/api/repairs' ? json(repairs) : url.startsWith('/api/planning') ? json(planning()) : null

afterEach(() => vi.unstubAllGlobals())

describe('PlanningView', () => {
  it('is in the navigation and shows Monday to Saturday with a row per mechanic', async () => {
    const { w } = await open((url) => base(url) ?? json({}))
    expect(w.get('nav a[href="/planning"]').text()).toBe('Planning')
    const heads = w.findAll('thead th').map((th) => th.text())
    expect(heads.slice(1).map((t) => t.replace(/\d{4}-.*/, ''))).toEqual(DAYS)
    expect(w.findAll('tbody tr')).toHaveLength(2)
    expect(w.text()).toContain('Mo')
    expect(w.text()).toContain('Jo')
  })

  it('shows a closed Saturday as Closed without a plan button', async () => {
    const { w } = await open((url) => base(url) ?? json({}))
    const cell = w.get('[data-testid="planning-cell-mech-1-2027-01-09"]')
    expect(cell.text()).toContain('Closed')
    expect(cell.find('button').exists()).toBe(false)
    expect(w.get('[data-testid="planning-cell-mech-1-2027-01-08"]').text()).toContain('0 / 8 h')
  })

  it('shows an over-booked day with the planned hours and the urgent mark', async () => {
    const p = planning()
    p.mechanics[0].days[0] = { date: '2027-01-04', plannedHours: 10, overBooked: true, entries: [
      { repairId: 'r1', number: 'R-0001', hours: 2, urgent: true }, { repairId: 'r9', number: 'R-0009', hours: 8, urgent: false }] }
    const { w } = await open((url) => (url.startsWith('/api/planning') ? json(p) : base(url) ?? json({})))
    const cell = w.get('[data-testid="planning-cell-mech-1-2027-01-04"]')
    expect(cell.get('[data-testid="cell-over"]').text()).toContain('Over-booked: 10 h planned')
    expect(cell.get('[data-testid="urgent-badge"]').text()).toContain('Urgent')
    expect(cell.findAll('[data-testid="cell-entry"]')).toHaveLength(2)
  })

  it('offers only open repairs and shows urgent ones as Urgent', async () => {
    const { w } = await open((url) => base(url) ?? json({}))
    const opts = w.findAll('[data-testid="plan-repair-select"] option').map((o) => o.text())
    expect(opts).toEqual(['Choose a repair', 'R-0001 – Brakes (Urgent)'])
    expect(w.findAll('[data-testid="plan-day"] option')).toHaveLength(5)
  })

  it('plans a repair: reads the ETag, sends If-Match and reloads', async () => {
    let planned = false
    const { w, fetchMock } = await open((url, init) => {
      if (url === '/api/repairs/r1' && !init?.method) return Promise.resolve(new Response('{}', { status: 200, headers: { ETag: '"3"' } }))
      if (url === '/api/repairs/r1/plan') { planned = true; return json({ id: 'r1', number: 'R-0001' }) }
      return base(url) ?? json({})
    })
    await w.get('[data-testid="plan-repair-select"]').setValue('r1')
    await w.get('[data-testid="plan-mechanic"]').setValue('mech-2')
    await w.get('[data-testid="plan-day"]').setValue('2027-01-05')
    await w.get('[data-testid="plan-hours"]').setValue('2,5')
    await w.get('[data-testid="plan-form"]').trigger('submit')
    await flushPromises()
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/repairs/r1/plan')!
    expect(planned).toBe(true)
    expect(call[1]!.method).toBe('PUT')
    expect((call[1]!.headers as Record<string, string>)['If-Match']).toBe('"3"')
    expect(JSON.parse(String(call[1]!.body))).toEqual({ mechanicId: 'mech-2', date: '2027-01-05', hours: 2.5 })
    expect(w.get('[data-testid="planning-notice"]').text()).toContain('R-0001 is planned on Jo')
    expect(w.find('[data-testid="planning-error"]').exists()).toBe(false)
  })

  it('shows why the API refused the plan', async () => {
    const msg = 'Not enough room on 2027-01-05: 8 h already planned of 8 h, 0 h free.'
    const { w } = await open((url, init) => {
      if (url === '/api/repairs/r1' && !init?.method) return json({})
      if (url === '/api/repairs/r1/plan') return json({ error: msg, field: 'hours' }, 409)
      return base(url) ?? json({})
    })
    await w.get('[data-testid="plan-repair-select"]').setValue('r1')
    await w.get('[data-testid="plan-hours"]').setValue('1')
    await w.get('[data-testid="plan-form"]').trigger('submit')
    await flushPromises()
    const err = w.get('[data-testid="planning-error"]')
    expect(err.attributes('role')).toBe('alert')
    expect(err.text()).toBe(msg)
  })

  it('validates the form before calling the API', async () => {
    const { w, fetchMock } = await open((url) => base(url) ?? json({}))
    const calls = fetchMock.mock.calls.length
    await w.get('[data-testid="plan-form"]').trigger('submit')
    expect(w.get('[data-testid="planning-error"]').text()).toContain('Choose a repair')
    await w.get('[data-testid="plan-repair-select"]').setValue('r1')
    await w.get('[data-testid="plan-form"]').trigger('submit')
    expect(w.get('[data-testid="planning-error"]').text()).toContain('hours')
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('steps through weeks and goes back to this week', async () => {
    const { w, router, fetchMock } = await open((url) => base(url) ?? json({}))
    const weeks = () => fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith('/api/planning'))
    expect(weeks()).toEqual(['/api/planning'])
    await w.get('[data-testid="week-next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.week).toBe('2027-01-11')
    await w.get('[data-testid="week-prev"]').trigger('click')
    await w.get('[data-testid="week-prev"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.week).toBe('2026-12-28')
    await w.get('[data-testid="week-today"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.week).toBeUndefined()
    expect(weeks().at(-1)).toBe('/api/planning')
  })

  it('opens the week from the URL', async () => {
    const { fetchMock } = await open((url) => base(url) ?? json({}), '/planning?week=2027-03-06')
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/planning?week=2027-03-06')).toBe(true)
  })

  it('quick clicks step from the requested week, not the one still on screen', async () => {
    const pending: Array<() => void> = []
    const { w, router } = await open((url) => {
      if (url.startsWith('/api/planning?week=')) { // later weeks answer slowly
        const wk = url.split('=')[1]
        return new Promise((res) => { pending.push(() => res(new Response(JSON.stringify(planning(wk))))) })
      }
      return base(url) ?? json({})
    })
    await w.get('[data-testid="week-prev"]').trigger('click')
    await w.get('[data-testid="week-prev"]').trigger('click') // no response yet
    await flushPromises()
    expect(router.currentRoute.value.query.week).toBe('2026-12-21')
    await w.get('[data-testid="week-next"]').trigger('click')
    await w.get('[data-testid="week-next"]').trigger('click')
    await w.get('[data-testid="week-next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.week).toBe('2027-01-11')
    pending.forEach((f) => f())
    await flushPromises()
  })

  it('a quick Previous click after This week steps from the current week', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-13T10:00:00Z')) // Wednesday; Monday is 2027-01-11
    try {
      const { w, router } = await open((url) => base(url) ?? json({}), '/planning?week=2027-03-01')
      await w.get('[data-testid="week-today"]').trigger('click')
      await w.get('[data-testid="week-prev"]').trigger('click') // before anything has loaded
      await flushPromises()
      expect(router.currentRoute.value.query.week).toBe('2027-01-04')
    } finally {
      vi.useRealTimers()
    }
  })

  it('steps out of an invalid ?week= without throwing', async () => {
    const { w, router } = await open((url) => (url.startsWith('/api/planning?week=abc') ? json({ error: 'bad', field: 'week' }, 400) : base(url) ?? json({})), '/planning?week=abc')
    await w.get('[data-testid="week-next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.week).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('ignores an older week response that arrives after a newer one', async () => {
    let releaseOld: () => void = () => {}
    const { w, router } = await open((url) => {
      if (url === '/api/planning?week=2027-01-11') return new Promise((res) => { releaseOld = () => res(new Response(JSON.stringify(planning('2027-01-11')))) })
      if (url === '/api/planning?week=2027-01-04') return json(planning('2027-01-04'))
      return base(url) ?? json({})
    })
    await router.push('/planning?week=2027-01-11') // slow
    await router.push('/planning?week=2027-01-04') // fast, newest
    await flushPromises()
    expect(w.get('[data-testid="week-label"]').text()).toBe('Week of 2027-01-04')
    releaseOld()
    await flushPromises()
    expect(w.get('[data-testid="week-label"]').text()).toBe('Week of 2027-01-04')
  })
})
