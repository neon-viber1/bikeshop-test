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
export interface Customer { id: string; name: string; phone: string; email: string }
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
