export const BIKE_TYPES = ['city', 'road', 'mountain', 'cargo', 'electric'] as const
export type BikeType = (typeof BIKE_TYPES)[number]

export interface Bike {
  id: string
  customerId: string
  brand: string
  model: string
  frameNumber: string
  type: BikeType
}
export interface Customer {
  id: string
  name: string
  phone: string
  email?: string
}
export interface BikePage {
  items: Bike[]
  total: number
  page: number
  pageSize: number
}
export interface BikeParams {
  q: string
  customerId?: string
  type: string
  sort: string
  page: number
}

export async function fetchBikes(p: BikeParams, signal?: AbortSignal): Promise<BikePage> {
  const qs = new URLSearchParams()
  if (p.q) qs.set('q', p.q)
  if (p.customerId) qs.set('customerId', p.customerId)
  if (p.type) qs.set('type', p.type)
  if (p.sort) qs.set('sort', p.sort)
  qs.set('page', String(p.page))
  const res = await fetch('/api/bikes?' + qs.toString(), { signal })
  if (!res.ok) throw new Error('Request failed: ' + res.status)
  return res.json()
}

export async function fetchCustomers(signal?: AbortSignal): Promise<Customer[]> {
  const res = await fetch('/api/customers', { signal })
  if (!res.ok) throw new Error('Request failed: ' + res.status)
  return res.json()
}

export interface Repair {
  id: string
  number: string
  bikeId: string
  description: string
  status: string
  mechanicId: string
  urgent?: boolean
  createdAt: string
  updatedAt: string
}
export interface StatusChange { from: string; to: string; at: string }
export interface RepairPart {
  id: string
  partId: string
  sku: string
  name: string
  unitPriceCents: number
  quantity: number
  lineTotalCents: number
}
export interface Labour { minutes: number; rateCents: number; totalCents: number }
export interface Totals { partsCents: number; labourCents: number; totalCents: number }
export interface Quote {
  id: string
  repairId: string
  code: string
  status: 'pending' | 'approved' | 'declined'
  remark: string
  lines: RepairPart[]
  labourMinutes: number
  partsCents: number
  labourCents: number
  subtotalCents: number
  vatCents: number
  totalCents: number
  createdAt: string
  decidedAt: string | null
  path: string
  /** The repair still has exactly the parts and labour of the quote. */
  current: boolean
  /** Approved and still current: the only state that counts as approval. */
  valid: boolean
}
export interface PublicQuoteLine { name: string; quantity: number; unitPriceCents: number; lineTotalCents: number }
export interface PublicQuote {
  number: string
  description: string
  bike: string
  lines: PublicQuoteLine[]
  labourMinutes: number
  partsCents: number
  labourCents: number
  subtotalCents: number
  vatCents: number
  totalCents: number
  status: 'pending' | 'approved' | 'declined'
  remark: string
  current: boolean
  open: boolean
}
export interface RepairWithHistory extends Repair {
  plan?: { repairId: string; mechanicId: string; date: string; hours: number } | null
  quote?: Quote | null
  history: StatusChange[]
  parts: RepairPart[]
  labour: Labour
  totals: Totals
}
export interface Part {
  id: string
  sku: string
  name: string
  priceCents: number
  stock: number
  minimumStock: number
}
export interface BikeWithCustomer {
  id: string
  brand: string
  model: string
  frameNumber: string
  type: string
  customer: Customer
}
export interface Mechanic { id: string; name: string }

export const CONFLICT_MESSAGE = 'This repair was changed by someone else. Your change was not saved.'

export class ApiError extends Error {
  constructor(public status: number, message: string, public allowed?: string[], public current?: RepairWithHistory) {
    super(message)
  }
}

// ETag of each repair from its latest response; changes of a repair send it as If-Match.
const repairETags = new Map<string, string>()
const repairIdOf = (url: string) => /^\/api\/repairs\/([^/?]+)(?:\/(?:status|parts|labour|plan|urgent)(?:\/|$|\?)|$)/.exec(url)?.[1]

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const rid = repairIdOf(url)
  if (rid && init?.method && init.method !== 'GET') {
    const etag = repairETags.get(rid)
    if (etag) init = { ...init, headers: { ...init.headers, 'If-Match': etag } }
  }
  const res = await fetch(url, init)
  const tag = res.headers?.get?.('ETag')
  if (rid && tag) repairETags.set(rid, tag)
  let body: any = null
  try { body = await res.json() } catch { /* no body */ }
  if (res.status === 412) throw new ApiError(412, CONFLICT_MESSAGE, undefined, body ?? undefined)
  if (!res.ok) throw new ApiError(res.status, body?.error ?? `Request failed (${res.status})`, body?.allowed)
  return body as T
}

export const getRepair = (id: string) => request<RepairWithHistory>(`/api/repairs/${encodeURIComponent(id)}`)
export const getBike = (id: string) => request<BikeWithCustomer>(`/api/bikes/${encodeURIComponent(id)}`)
export const listMechanics = () => request<Mechanic[]>('/api/mechanics')
export const listRepairs = () => request<Repair[]>('/api/repairs')
export const patchStatus = (id: string, status: string) =>
  request<Repair>(`/api/repairs/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })

export interface RepairHit extends Repair { bike: Omit<Bike, 'customerId'> & { customerId?: string }; customer: Customer }
export interface SearchResult {
  customers: Customer[]
  bikes: BikeWithCustomer[]
  repairs: RepairHit[]
  customersTotal: number
  bikesTotal: number
  repairsTotal: number
}

export async function search(q: string, signal?: AbortSignal): Promise<SearchResult> {
  const res = await fetch('/api/search?' + new URLSearchParams({ q }).toString(), { signal })
  if (!res.ok) throw new Error('Request failed: ' + res.status)
  return res.json()
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const repairUrl = (id: string) => `/api/repairs/${encodeURIComponent(id)}`

export const listParts = () => request<Part[]>('/api/parts')
export const addRepairPart = (id: string, partId: string, quantity: number) =>
  request<RepairWithHistory>(`${repairUrl(id)}/parts`, json('POST', { partId, quantity }))
export const setRepairPartQty = (id: string, lineId: string, quantity: number) =>
  request<RepairWithHistory>(`${repairUrl(id)}/parts/${encodeURIComponent(lineId)}`, json('PATCH', { quantity }))
export const removeRepairPart = (id: string, lineId: string) =>
  request<RepairWithHistory>(`${repairUrl(id)}/parts/${encodeURIComponent(lineId)}`, json('DELETE'))
export const setLabour = (id: string, minutes: number) =>
  request<RepairWithHistory>(`${repairUrl(id)}/labour`, json('PUT', { minutes }))

export const createQuote = (id: string) => request<Quote>(`${repairUrl(id)}/quote`, json('POST'))
export const getPublicQuote = (code: string) => request<PublicQuote>(`/api/quotes/${encodeURIComponent(code)}`)
export const decideQuote = (code: string, decision: 'approve' | 'decline', remark: string) =>
  request<PublicQuote>(`/api/quotes/${encodeURIComponent(code)}/decision`, json('POST', { decision, remark }))

export const setUrgent = (id: string, urgent: boolean) =>
  request<RepairWithHistory>(`${repairUrl(id)}/urgent`, json('PATCH', { urgent }))

export interface PlanningEntry { repairId: string; number: string; hours: number; urgent: boolean }
export interface PlanningCell { date: string; plannedHours: number; overBooked: boolean; entries: PlanningEntry[] }
export interface PlanningDay { date: string; weekday: string; open: boolean; closedReason: string }
export interface PlanningMechanic { id: string; name: string; days: PlanningCell[] }
export interface PlanningWeek { weekStart: string; days: PlanningDay[]; mechanics: PlanningMechanic[] }
export const getPlanning = (week?: string) =>
  request<PlanningWeek>(`/api/planning${week ? `?week=${encodeURIComponent(week)}` : ''}`)
// The repair is read first so the plan change carries its current ETag as If-Match.
export async function planRepair(id: string, mechanicId: string, date: string, hours: number) {
  await getRepair(id)
  return request<RepairWithHistory>(`${repairUrl(id)}/plan`, json('PUT', { mechanicId, date, hours }))
}
