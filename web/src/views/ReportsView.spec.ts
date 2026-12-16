import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ReportsView from './ReportsView.vue'

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }))

const weeks = Array.from({ length: 12 }, (_, i) => ({
  start: `2026-03-${String(30 + 0)}`.replace('30', String(i + 1).padStart(2, '0')),
  end: '2026-04-05', repairs: i % 2 ? 0 : 2, averageDays: i % 2 ? null : 2.44,
}))
const full = {
  timezone: 'Europe/Amsterdam', weeks, totalRepairs: 12, longestStatus: 'in_repair',
  steps: [
    { status: 'received', averageDays: 0.5, longest: false },
    { status: 'diagnosed', averageDays: 1, longest: false },
    { status: 'waiting_for_parts', averageDays: 0, longest: false },
    { status: 'in_repair', averageDays: 3.26, longest: true },
  ],
}

async function open(handler: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(handler))
  const w = mount(ReportsView)
  await flushPromises()
  return w
}
afterEach(() => vi.unstubAllGlobals())

describe('ReportsView', () => {
  it('renders 12 bars, No data for null weeks and one-decimal values', async () => {
    const w = await open(() => json(full))
    expect(w.findAll('[data-testid="week-bar"]')).toHaveLength(12)
    expect(w.findAll('[data-testid="week-nodata"]')).toHaveLength(6)
    expect(w.findAll('[data-testid="week-value"]').map((e) => e.text())).toEqual(Array(6).fill('2.4'))
    expect(w.find('[data-testid="turnaround-chart"]').attributes('role')).toBe('img')
  })

  it('shows all steps and the Longest badge only on the flagged one', async () => {
    const w = await open(() => json(full))
    const rows = w.findAll('[data-testid="step-row"]')
    expect(rows.map((r) => r.find('.step-name').text())).toEqual(['Received', 'Diagnosed', 'Waiting for parts', 'In repair'])
    expect(rows[3].text()).toContain('3.3 days')
    expect(w.findAll('[data-testid="longest-step"]')).toHaveLength(1)
    expect(rows[3].find('[data-testid="longest-step"]').text()).toBe('Longest')
  })

  it('shows an explanation instead of a chart without data', async () => {
    const w = await open(() => json({ ...full, totalRepairs: 0 }))
    expect(w.text()).toContain('No repairs became ready in the last 12 weeks yet.')
    expect(w.find('[data-testid="turnaround-chart"]').exists()).toBe(false)
  })

  it('shows an error and recovers with Retry', async () => {
    let fail = true
    const w = await open(() => { if (fail) { fail = false; return json({ error: 'boom' }, 500) } return json(full) })
    expect(w.text()).toContain('boom')
    await w.get('button').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="week-bar"]')).toHaveLength(12)
  })
})
