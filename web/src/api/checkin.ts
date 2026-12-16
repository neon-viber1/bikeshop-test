export interface Customer { id: string; name: string; phone: string; email: string }
export interface Bike { id: string; customerId: string; brand: string; model: string; frameNumber: string; type: string }
export interface Mechanic { id: string; name: string }
export interface Repair { id: string; number: string; bikeId: string; description: string; status: string; mechanicId: string; urgent?: boolean }

export class ApiError extends Error {
  constructor(message: string, public status: number, public field = '') {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    })
  } catch {
    throw new ApiError('Could not reach the server', 0)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(body.error || `Request failed (${res.status})`, res.status, body.field || '')
  return body as T
}

const post = <T>(path: string, data: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(data) })

export const OPEN_STATUSES = ['received', 'diagnosed', 'waiting_for_parts', 'in_repair', 'ready']

export const listCustomers = () => call<Customer[]>('/customers')
export const listMechanics = () => call<Mechanic[]>('/mechanics')
export const createCustomer = (c: { name: string; phone: string; email: string }) => post<Customer>('/customers', c)
export const deleteCustomer = (id: string) => call<unknown>(`/customers/${id}`, { method: 'DELETE' })
export const createBike = (b: Omit<Bike, 'id'>) => post<Bike>('/bikes', b)
export const createRepair = (r: { bikeId: string; description: string; mechanicId?: string; urgent?: boolean }) => post<Repair>('/repairs', r)

export async function listAllBikes(q = ''): Promise<Bike[]> {
  const out: Bike[] = []
  for (let page = 1; ; page++) {
    const res = await call<{ items: Bike[]; total: number }>(`/bikes?pageSize=100&page=${page}&q=${encodeURIComponent(q)}`)
    out.push(...res.items)
    if (out.length >= res.total || res.items.length === 0) return out
  }
}

export function listOpenRepairs(bikeId: string) {
  const qs = OPEN_STATUSES.map((s) => `status=${s}`).join('&')
  return call<Repair[]>(`/repairs?bikeId=${encodeURIComponent(bikeId)}&${qs}`)
}
