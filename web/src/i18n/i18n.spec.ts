import { afterEach, describe, expect, it } from 'vitest'
import { en } from './messages/en'
import { nl } from './messages/nl'
import { compareCatalogues } from './keys'
import {
  detectLocale, formatDate, formatDateTime, formatMoney, formatNumber, locale, localeFromLanguage, msg, setLocale, t, translate,
} from './index'

const plain = (s: string) => s.replace(/[  ]/g, ' ')

afterEach(() => {
  window.localStorage.clear()
  locale.value = 'en'
})

describe('catalogues', () => {
  it('have the same keys and placeholders in English and Dutch', () => {
    expect(compareCatalogues(en, nl, 'en', 'nl'), 'catalogue problems').toEqual([])
  })

  it('reports a key that exists in only one language', () => {
    const problems = compareCatalogues({ 'a.one': 'One', 'a.two': 'Two' }, { 'a.one': 'Een' })
    expect(problems).toEqual(['"a.two" exists in en but not in nl'])
    expect(compareCatalogues({ 'a.one': 'One' }, { 'a.one': 'Een', 'a.extra': 'Extra' })).toEqual(['"a.extra" exists in nl but not in en'])
  })

  it('reports a placeholder that differs between the languages', () => {
    expect(compareCatalogues({ 'a.n': 'Hello {name}' }, { 'a.n': 'Hallo' })).toEqual(['"a.n" has different placeholders in en and nl'])
  })

  it('has no empty text', () => {
    for (const [k, v] of Object.entries({ ...en })) expect(v, `en ${k}`).not.toBe('')
    for (const [k, v] of Object.entries({ ...nl })) expect(v, `nl ${k}`).not.toBe('')
  })
})

describe('detectLocale', () => {
  it.each([['nl'], ['nl-NL'], ['nl-BE'], ['NL-nl'], ['nl_NL']])('%s gives Dutch', (lang) => {
    expect(detectLocale(lang, null)).toBe('nl')
  })
  it.each([['en-US'], ['en-GB'], ['de-DE'], ['fr'], ['nld'], ['no'], [''], [undefined], [null]])('%s gives English', (lang) => {
    expect(detectLocale(lang as string | null | undefined, null)).toBe('en')
  })
  it('lets a stored choice win over the browser language', () => {
    expect(detectLocale('nl-NL', 'en')).toBe('en')
    expect(detectLocale('en-US', 'nl')).toBe('nl')
  })
  it('ignores a stored value that is not a language', () => {
    expect(detectLocale('nl-NL', 'fr')).toBe('nl')
    expect(localeFromLanguage('de')).toBe('en')
  })
})

describe('setLocale', () => {
  it('changes the language, the html lang, the title and the stored choice', () => {
    setLocale('nl')
    expect(locale.value).toBe('nl')
    expect(document.documentElement.lang).toBe('nl')
    expect(document.title).toBe(nl['app.title'])
    expect(window.localStorage.getItem('locale')).toBe('nl')
    setLocale('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe(en['app.title'])
    expect(window.localStorage.getItem('locale')).toBe('en')
  })
})

describe('t', () => {
  it('follows the active language and fills in values', () => {
    expect(t('customers.range', { range: '1-20', total: 25 })).toBe('1-20 of 25')
    locale.value = 'nl'
    expect(t('customers.range', { range: '1-20', total: 25 })).toBe('1-20 van 25')
  })
  it('returns the key for a missing text', () => {
    expect(translate('en', 'no.such.key')).toBe('no.such.key')
  })
  it('keeps an unknown placeholder visible', () => {
    expect(translate('en', 'workshop.moved', { number: 'R-1' })).toBe('R-1 moved to {to}')
  })
  it('msg shows server text as returned and keys in the active language', () => {
    expect(msg({ text: 'Frame number in use' })).toBe('Frame number in use')
    expect(msg({ key: 'common.retry' })).toBe('Retry')
    locale.value = 'nl'
    expect(msg({ key: 'common.retry' })).toBe(nl['common.retry'])
    expect(msg({ text: 'Frame number in use' })).toBe('Frame number in use')
    expect(msg(null)).toBe('')
  })
})

describe('formatting', () => {
  it('formats money per language', () => {
    expect(formatMoney(123450)).toBe('€1,234.50')
    locale.value = 'nl'
    expect(plain(formatMoney(123450))).toBe('€ 1.234,50')
  })
  it('formats zero and negative amounts', () => {
    expect(formatMoney(0)).toBe('€0.00')
    expect(formatMoney(-1250)).toBe('-€12.50')
    locale.value = 'nl'
    expect(plain(formatMoney(0))).toBe('€ 0,00')
    expect(plain(formatMoney(-1250))).toBe('€ -12,50')
  })
  it('formats numbers per language', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    locale.value = 'nl'
    expect(formatNumber(1234567)).toBe('1.234.567')
  })
  it('formats dates per language', () => {
    const d = new Date(2026, 11, 7, 9, 5)
    expect(formatDate(d)).toBe('07/12/2026')
    expect(formatDateTime(d)).toMatch(/^07\/12\/2026,? 09:05$/)
    locale.value = 'nl'
    expect(formatDate(d)).toBe('07-12-2026')
    expect(plain(formatDateTime(d))).toMatch(/^07-12-2026,? 09:05$/)
  })
})
