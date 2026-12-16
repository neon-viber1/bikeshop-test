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
  type: string
  sort: string
  page: number
}

export async function fetchBikes(p: BikeParams, signal?: AbortSignal): Promise<BikePage> {
  const qs = new URLSearchParams()
  if (p.q) qs.set('q', p.q)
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
  createdAt: string
  updatedAt: string
}
export interface StatusChange { from: string; to: string; at: string }
export interface RepairWithHistory extends Repair { history: StatusChange[] }
export interface BikeWithCustomer {
  id: string
  brand: string
  model: string
  frameNumber: string
  type: string
  customer: Customer
}
export interface Mechanic { id: string; name: string }

export class ApiError extends Error {
  constructor(public status: number, message: string, public allowed?: string[]) {
    super(message)
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  let body: any = null
  try { body = await res.json() } catch { /* no body */ }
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
