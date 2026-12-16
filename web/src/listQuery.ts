import { BIKE_TYPES } from './api'

export const SORTS = ['brand', 'customer', '-brand', '-customer']

export interface ListState {
  q: string
  customerId: string
  type: string
  sort: string
  page: number
}

type RawQuery = Record<string, unknown>

function first(v: unknown): string {
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' ? s : ''
}

export function parseQuery(query: RawQuery): ListState {
  const type = first(query.type)
  const sort = first(query.sort)
  const pageRaw = first(query.page)
  const page = /^\d+$/.test(pageRaw) ? parseInt(pageRaw, 10) : 1
  return {
    q: first(query.q),
    customerId: first(query.customerId),
    type: (BIKE_TYPES as readonly string[]).includes(type) ? type : '',
    sort: SORTS.includes(sort) ? sort : '',
    page: page >= 1 ? page : 1,
  }
}

export function toQuery(s: ListState): Record<string, string> {
  const out: Record<string, string> = {}
  if (s.q) out.q = s.q
  if (s.customerId) out.customerId = s.customerId
  if (s.type) out.type = s.type
  if (s.sort) out.sort = s.sort
  if (s.page > 1) out.page = String(s.page)
  return out
}

export function nextSort(current: string, column: string): string {
  return current === column ? '-' + column : column
}

export function ariaSort(current: string, column: string): 'ascending' | 'descending' | 'none' {
  if (current === column) return 'ascending'
  if (current === '-' + column) return 'descending'
  return 'none'
}
