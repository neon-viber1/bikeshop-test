import type { Status } from './flow'

export interface Repair {
  id: string
  number: string
  bikeId: string
  description: string
  status: Status
  mechanicId: string
  urgent?: boolean
  updatedAt: string
}
export interface Mechanic { id: string; name: string }
export interface Bike { id: string; customerId: string; brand: string; model: string }
export interface Customer { id: string; name: string }


async function getJSON<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Request failed (${res.status}) for ${url}`)
  return res.json() as Promise<T>
}

// ETag of each repair as the board last read it. A move sends it as If-Match, so a card
// that went stale (another tab or user changed the repair) is refused with 412.
const etags = new Map<string, string>()
const remember = (id: string, res: Response) => {
  const tag = res.headers?.get?.('ETag')
  if (tag) etags.set(id, tag)
}

export async function getRepairs(statuses: Status[]): Promise<Repair[]> {
  const list = await getJSON<Repair[]>(`/api/repairs?${statuses.map((s) => `status=${s}`).join('&')}`)
  // The list has no ETags: read each repair once so every card carries the tag of its loaded state.
  return Promise.all(list.map(async (r) => {
    try {
      const res = await fetch(`/api/repairs/${encodeURIComponent(r.id)}`)
      if (!res.ok) { etags.delete(r.id); return r }
      remember(r.id, res)
      const detail = await res.json()
      return detail && typeof detail.status === 'string' ? { ...r, status: detail.status, mechanicId: detail.mechanicId ?? '', updatedAt: detail.updatedAt } : r
    } catch {
      etags.delete(r.id)
      return r
    }
  }))
}
export const getMechanics = () => getJSON<Mechanic[]>('/api/mechanics')
export const getCustomers = () => getJSON<Customer[]>('/api/customers')
export async function getBikes(): Promise<Bike[]> {
  const page = await getJSON<{ items: Bike[] }>('/api/bikes?pageSize=100')
  return page.items
}
export const getBike = (id: string) => getJSON<Bike>(`/api/bikes/${id}`)

export const CONFLICT_MESSAGE = 'This repair was changed by someone else. Your change was not saved.'

export class MoveError extends Error {
  /** `code` says which client-made message this is, so the board can word it in the active language. */
  constructor(
    message: string,
    public current?: Omit<Repair, 'status'> & { status: string },
    public code?: 'conflict' | 'unreachable' | 'answered',
    public httpStatus?: number,
  ) { super(message) }
}

export async function patchStatus(id: string, status: Status): Promise<Repair> {
  const etag = etags.get(id)
  let res: Response
  try {
    res = await fetch(`/api/repairs/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) },
      body: JSON.stringify({ status }),
    })
  } catch {
    throw new MoveError('the server could not be reached', undefined, 'unreachable')
  }
  remember(id, res)
  let body: any = null
  try { body = await res.json() } catch { /* no body */ }
  if (res.status === 412) throw new MoveError(CONFLICT_MESSAGE, body ?? undefined, 'conflict')
  if (!res.ok) {
    throw new MoveError(typeof body?.error === 'string' ? body.error : `the server answered ${res.status}`, undefined, typeof body?.error === 'string' ? undefined : 'answered', res.status)
  }
  return body
}
