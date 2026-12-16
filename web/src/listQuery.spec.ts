import { describe, expect, it } from 'vitest'
import { ariaSort, nextSort, parseQuery, toQuery } from './listQuery'

describe('listQuery', () => {
  it('parses defaults and sanitises bad values', () => {
    expect(parseQuery({})).toEqual({ q: '', type: '', sort: '', page: 1 })
    expect(parseQuery({ type: 'boat', sort: 'model', page: '0' })).toEqual({ q: '', type: '', sort: '', page: 1 })
    expect(parseQuery({ page: 'abc' }).page).toBe(1)
    expect(parseQuery({ q: 'gaz', type: 'cargo', sort: '-brand', page: '2' })).toEqual({
      q: 'gaz', type: 'cargo', sort: '-brand', page: 2,
    })
  })
  it('omits defaults in toQuery', () => {
    expect(toQuery({ q: '', type: '', sort: '', page: 1 })).toEqual({})
    expect(toQuery({ q: 'a', type: 'road', sort: 'brand', page: 3 })).toEqual({ q: 'a', type: 'road', sort: 'brand', page: '3' })
  })
  it('cycles sort', () => {
    expect(nextSort('', 'brand')).toBe('brand')
    expect(nextSort('brand', 'brand')).toBe('-brand')
    expect(nextSort('-brand', 'brand')).toBe('brand')
    expect(nextSort('-customer', 'brand')).toBe('brand')
    expect(ariaSort('-brand', 'brand')).toBe('descending')
    expect(ariaSort('brand', 'customer')).toBe('none')
  })
})
