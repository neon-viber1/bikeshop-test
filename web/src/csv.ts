import { translate, type MessageKey, type Params } from './i18n'
import type { Part } from './parts'

export const MAX_CSV_BYTES = 1048576
export const REQUIRED_COLUMNS = ['sku', 'name', 'price', 'stock', 'minimum'] as const

export interface CsvRecord {
  line: number
  cells: string[]
}

/** Splits CSV text into records (RFC 4180 style). The separator is detected from the header line. */
export function parseCsv(input: string): { records: CsvRecord[]; separator: string } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  const separator = detectSeparator(text)
  const records: CsvRecord[] = []
  let cells: string[] = []
  let cell = ''
  let inQuotes = false
  let line = 1
  let startLine = 1
  let touched = false
  const endCell = () => {
    cells.push(cell)
    cell = ''
  }
  const endRecord = () => {
    endCell()
    if (!(cells.length === 1 && cells[0].trim() === '' && !touched)) records.push({ line: startLine, cells })
    cells = []
    touched = false
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else inQuotes = false
      } else {
        if (c === '\n') line++
        cell += c
      }
    } else if (c === '"') {
      inQuotes = true
      touched = true
    } else if (c === separator) {
      touched = true
      endCell()
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endRecord()
      line++
      startLine = line
    } else {
      cell += c
      touched = true
    }
  }
  if (cell !== '' || cells.length > 0 || touched) endRecord()
  return { records, separator }
}

function detectSeparator(text: string): string {
  let commas = 0
  let semis = 0
  let q = false
  for (const c of text) {
    if (c === '"') q = !q
    else if (!q && (c === '\n' || c === '\r')) break
    else if (!q && c === ',') commas++
    else if (!q && c === ';') semis++
  }
  return semis > commas ? ';' : ','
}

export interface ParsedRow {
  line: number
  part?: Omit<Part, 'id'>
  /** English text of the problem (for logs and tests); the page shows `issue` in the active language. */
  error?: string
  issue?: Issue
}

/** A problem with a file or row as a catalogue key, so it can be shown in the active language. */
export interface Issue { key: MessageKey; params?: Params }
const english = (i: Issue) => translate('en', i.key, i.params)

export type ParseResult = { error: string; issue: Issue; rows?: undefined } | { error?: undefined; issue?: undefined; rows: ParsedRow[] }

const wholeNumber = /^\d+$/

/** Converts "12.50", "12,50" or "12.5" to cents without floating point maths. */
export function parsePriceCents(s: string): number | null {
  const m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s.trim())
  if (!m) return null
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

export function parseParts(text: string): ParseResult {
  const { records } = parseCsv(text)
  const columnsIssue = (list: readonly string[]): ParseResult => {
    const issue: Issue = { key: 'csv.error.missingColumns', params: { columns: list.join(', ') } }
    return { error: english(issue), issue }
  }
  if (records.length === 0) return columnsIssue(REQUIRED_COLUMNS)
  const header = records[0].cells.map((h) => h.trim().toLowerCase())
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c))
  if (missing.length) return columnsIssue(missing)
  const idx = Object.fromEntries(REQUIRED_COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<
    (typeof REQUIRED_COLUMNS)[number],
    number
  >
  const need = Math.max(...Object.values(idx)) + 1
  const seen = new Map<string, number>()
  const rows: ParsedRow[] = []
  for (const rec of records.slice(1)) {
    const fail = (key: MessageKey, params?: Params) => {
      const issue = { key, params }
      rows.push({ line: rec.line, error: english(issue), issue })
    }
    if (rec.cells.length < need) {
      fail('csv.error.tooFewColumns')
      continue
    }
    const get = (c: (typeof REQUIRED_COLUMNS)[number]) => rec.cells[idx[c]].trim()
    const sku = get('sku')
    const name = get('name')
    if (!sku) { fail('csv.error.sku'); continue }
    if (!name) { fail('csv.error.name'); continue }
    const priceCents = parsePriceCents(get('price'))
    if (priceCents === null) { fail('csv.error.price'); continue }
    const stockS = get('stock')
    if (!wholeNumber.test(stockS) || !Number.isSafeInteger(Number(stockS))) { fail('csv.error.stock'); continue }
    const minS = get('minimum')
    if (!wholeNumber.test(minS) || !Number.isSafeInteger(Number(minS))) { fail('csv.error.minimum'); continue }
    const key = sku.toLowerCase()
    const first = seen.get(key)
    if (first !== undefined) { fail('csv.error.duplicate', { line: first }); continue }
    seen.set(key, rec.line)
    rows.push({ line: rec.line, part: { sku, name, priceCents, stock: Number(stockS), minimumStock: Number(minS) } })
  }
  return { rows }
}

export type RowStatus = 'new' | 'changed' | 'unchanged' | 'invalid'
export interface Change {
  field: 'name' | 'price' | 'stock' | 'minimum'
  from: string | number
  to: string | number
}
export interface ClassifiedRow extends ParsedRow {
  status: RowStatus
  existing?: Part
  changes: Change[]
}

export function classifyRows(rows: ParsedRow[], existing: Part[]): ClassifiedRow[] {
  const bySku = new Map(existing.map((p) => [p.sku.toLowerCase(), p]))
  return rows.map((r) => {
    if (!r.part) return { ...r, status: 'invalid' as const, changes: [] }
    const old = bySku.get(r.part.sku.toLowerCase())
    if (!old) return { ...r, status: 'new' as const, changes: [] }
    const changes: Change[] = []
    if (old.name !== r.part.name) changes.push({ field: 'name', from: old.name, to: r.part.name })
    if (old.priceCents !== r.part.priceCents) changes.push({ field: 'price', from: old.priceCents, to: r.part.priceCents })
    if (old.stock !== r.part.stock) changes.push({ field: 'stock', from: old.stock, to: r.part.stock })
    if (old.minimumStock !== r.part.minimumStock) changes.push({ field: 'minimum', from: old.minimumStock, to: r.part.minimumStock })
    return { ...r, status: changes.length ? ('changed' as const) : ('unchanged' as const), existing: old, changes }
  })
}

/** Prefixes a quote to text a spreadsheet could run as a formula, then quotes it for CSV when needed. */
export function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function centsToDecimal(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}

export function toCsv(parts: Pick<Part, 'sku' | 'name' | 'priceCents' | 'stock' | 'minimumStock'>[]): string {
  const lines = ['sku,name,price,stock,minimum']
  for (const p of parts) {
    lines.push([csvText(p.sku), csvText(p.name), centsToDecimal(p.priceCents), p.stock, p.minimumStock].join(','))
  }
  return lines.join('\r\n') + '\r\n'
}
