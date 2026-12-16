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
