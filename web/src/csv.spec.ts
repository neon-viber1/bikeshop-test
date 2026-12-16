import { describe, expect, it } from 'vitest'
import { classifyRows, parseCsv, parseParts, toCsv } from './csv'
import type { Part } from './parts'

const ok = (t: string) => {
  const r = parseParts(t)
  if (r.error !== undefined) throw new Error(r.error)
  return r.rows
}

describe('parseParts', () => {
  it('reads comma files and both price formats', () => {
    const rows = ok('sku,name,price,stock,minimum\nA,Bell,12.50,3,1\nB,Horn,"12,50",4,2\nC,Lamp,12.5,1,0\n')
    expect(rows.map((r) => r.part?.priceCents)).toEqual([1250, 1250, 1250])
    expect(rows.map((r) => r.line)).toEqual([2, 3, 4])
  })
  it('reads semicolon files, any column order, case-insensitive header', () => {
    const rows = ok('Minimum;SKU;Name;Price;Stock\n1;A;Bell;12,50;3\n')
    expect(rows[0].part).toEqual({ sku: 'A', name: 'Bell', priceCents: 1250, stock: 3, minimumStock: 1 })
  })
  it('ignores BOM and handles CRLF', () => {
    const rows = ok('﻿sku,name,price,stock,minimum\r\nA,Bell,1,1,1\r\n\r\nB,Horn,2,1,1')
    expect(rows.map((r) => r.line)).toEqual([2, 4])
  })
  it('reads quoted fields with separators, quotes and line breaks', () => {
    const rows = ok('sku,name,price,stock,minimum\nA,"Chain, 9""-speed\nlong",3.00,1,0\nB,Horn,bad,1,1\n')
    expect(rows[0].part?.name).toBe('Chain, 9"-speed\nlong')
    expect(rows[1]).toMatchObject({ line: 4, error: 'Price must be a number like 12.50 or 12,50' })
  })
  it('reports missing columns', () => {
    expect(parseParts('sku,name,price,stock\nA,B,1,1')).toMatchObject({ error: 'Missing required column(s): minimum', issue: { key: 'csv.error.missingColumns', params: { columns: 'minimum' } } })
  })
  it('reports each invalid reason with a line number', () => {
    const rows = ok(
      [
        'sku,name,price,stock,minimum',
        ',N,1,1,1',
        'S,,1,1,1',
        'S,N,-1,1,1',
        'S,N,1,-1,1',
        'S,N,1,1,1.5',
        'S,N,1',
        'D,N,1,1,1',
        'd,N,1,1,1',
      ].join('\n'),
    )
    expect(rows.map((r) => r.error)).toEqual([
      'SKU is required',
      'Name is required',
      'Price must be a number like 12.50 or 12,50',
      'Stock must be a whole number of 0 or more',
      'Minimum must be a whole number of 0 or more',
      'Row has too few columns',
      undefined,
      'Duplicate SKU, first seen on line 8',
    ])
    expect(rows[7].line).toBe(9)
  })
})

describe('parseCsv', () => {
  it('detects the separator from the header only', () => {
    expect(parseCsv('a;b\n1,2,3').separator).toBe(';')
    expect(parseCsv('a,b\n1;2;3').separator).toBe(',')
  })
})

describe('classifyRows', () => {
  const existing: Part[] = [{ id: '1', sku: 'A', name: 'Bell', priceCents: 1250, stock: 3, minimumStock: 1 }]
  it('classifies new, changed, unchanged and invalid', () => {
    const rows = ok('sku,name,price,stock,minimum\na,Bell,12.50,3,1\nA2,X,1,1,1\n')
    expect(classifyRows(rows, existing).map((r) => r.status)).toEqual(['unchanged', 'new'])
    const c = classifyRows(ok('sku,name,price,stock,minimum\nA,Bell,13,5,1\n'), existing)[0]
    expect(c.status).toBe('changed')
    expect(c.changes).toEqual([
      { field: 'price', from: 1250, to: 1300 },
      { field: 'stock', from: 3, to: 5 },
    ])
    expect(classifyRows([{ line: 2, error: 'x' }], existing)[0].status).toBe('invalid')
  })
})

describe('toCsv', () => {
  const p = (sku: string, name: string) => ({ sku, name, priceCents: 1205, stock: 1, minimumStock: 0 })
  it('prefixes formula characters', () => {
    for (const v of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\tx', '\rx']) {
      const line = toCsv([p('S', v)]).split('\r\n')[1]
      expect(line.includes(`'${v}`)).toBe(true)
    }
    expect(toCsv([p('S', '=1')])).toBe("sku,name,price,stock,minimum\r\nS,'=1,12.05,1,0\r\n")
  })
  it('quotes commas, quotes and line breaks', () => {
    expect(toCsv([p('S', 'a,"b"\nc')])).toBe('sku,name,price,stock,minimum\r\nS,"a,""b""\nc",12.05,1,0\r\n')
    expect(toCsv([p('S', '=a,"b"')])).toContain(`"'=a,""b"""`)
  })
})
