import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { adjustStock, formatPrice, isLow, type Part } from './parts'
import { locale } from './i18n'
import AdjustStockDialog from './components/AdjustStockDialog.vue'

describe('formatPrice', () => {
  it('formats cents as euros in the active language', () => {
    expect(formatPrice(1250)).toBe('€12.50')
    expect(formatPrice(0)).toBe('€0.00')
    expect(formatPrice(99)).toBe('€0.99')
    expect(formatPrice(249900)).toBe('€2,499.00')
    locale.value = 'nl'
    expect(formatPrice(1250).replace(/\s/g, ' ')).toBe('€ 12,50')
    expect(formatPrice(249900).replace(/\s/g, ' ')).toBe('€ 2.499,00')
    locale.value = 'en'
  })
})

describe('isLow', () => {
  it('is low at or below the minimum', () => {
    expect(isLow({ stock: 3, minimumStock: 3 })).toBe(true)
    expect(isLow({ stock: 4, minimumStock: 10 })).toBe(true)
    expect(isLow({ stock: 20, minimumStock: 5 })).toBe(false)
  })
})

const part: Part = { id: 'p1', sku: 'X-1', name: 'Chain', priceCents: 1250, stock: 1, minimumStock: 2 }

afterEach(() => vi.unstubAllGlobals())

describe('adjustStock', () => {
  it('throws the API error text', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'insufficient stock' }) }))
    await expect(adjustStock('p1', -5, 'sale')).rejects.toThrow('insufficient stock')
  })
})

describe('AdjustStockDialog', () => {
  it('keeps the typed values and shows the error when the API refuses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'insufficient stock' }) }))
    const w = mount(AdjustStockDialog, { props: { part }, attachTo: document.body })
    await w.get('#adjust-amount').setValue('-5')
    await w.get('#adjust-reason').setValue('sale')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('[role=alert]').text()).toBe('insufficient stock')
    expect((w.get('#adjust-amount').element as HTMLInputElement).value).toBe('-5')
    expect((w.get('#adjust-reason').element as HTMLInputElement).value).toBe('sale')
    expect(w.emitted('saved')).toBeUndefined()
    w.unmount()
  })

  it('rejects an empty reason and a zero amount', async () => {
    const w = mount(AdjustStockDialog, { props: { part } })
    await w.get('#adjust-amount').setValue('0')
    await w.get('#adjust-reason').setValue('x')
    await w.get('form').trigger('submit')
    expect(w.get('[role=alert]').text()).toContain('whole number')
    await w.get('#adjust-amount').setValue('2')
    await w.get('#adjust-reason').setValue('  ')
    await w.get('form').trigger('submit')
    expect(w.get('[role=alert]').text()).toContain('reason')
  })

  it('emits close on Escape', async () => {
    const w = mount(AdjustStockDialog, { props: { part } })
    await w.get('[role=dialog]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('ignores Escape while a save is in flight', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    const w = mount(AdjustStockDialog, { props: { part } })
    await w.get('#adjust-amount').setValue('2')
    await w.get('#adjust-reason').setValue('delivery')
    await w.get('form').trigger('submit')
    await w.get('[role=dialog]').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toBeUndefined()
    expect(w.findAll('button')[1].attributes('disabled')).toBeDefined()
  })
})
