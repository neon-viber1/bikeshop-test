import type { Status } from './flow'

export interface Repair {
  id: string
  number: string
  bikeId: string
  description: string
  status: Status
  mechanicId: string
  updatedAt: string
}
export interface Mechanic { id: string; name: string }
export interface Bike { id: string; customerId: string; brand: string; model: string }
export interface Customer { id: string; name: string }

export class MoveError extends Error {}

async function getJSON<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Request failed (${res.status}) for ${url}`)
  return res.json() as Promise<T>
}

export function getRepairs(statuses: Status[]): Promise<Repair[]> {
  return getJSON(`/api/repairs?${statuses.map((s) => `status=${s}`).join('&')}`)
}
export const getMechanics = () => getJSON<Mechanic[]>('/api/mechanics')
export const getCustomers = () => getJSON<Customer[]>('/api/customers')
export async function getBikes(): Promise<Bike[]> {
  const page = await getJSON<{ items: Bike[] }>('/api/bikes?pageSize=100')
  return page.items
}
export const getBike = (id: string) => getJSON<Bike>(`/api/bikes/${id}`)

export async function patchStatus(id: string, status: Status): Promise<Repair> {
  let res: Response
  try {
    res = await fetch(`/api/repairs/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
  } catch {
    throw new MoveError('the server could not be reached')
  }
  if (!res.ok) {
    let msg = `the server answered ${res.status}`
    try {
      const body = await res.json()
      if (body && typeof body.error === 'string') msg = body.error
    } catch { /* keep default message */ }
    throw new MoveError(msg)
  }
  return res.json()
}
