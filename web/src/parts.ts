export interface Part {
  id: string
  sku: string
  name: string
  priceCents: number
  stock: number
  minimumStock: number
}

/** A part is low on stock when its stock is at or below its minimum. */
export function isLow(p: Pick<Part, 'stock' | 'minimumStock'>): boolean {
  return p.stock <= p.minimumStock
}

/** Formats whole cents as euros, e.g. 1250 -> "€ 12,50", 249900 -> "€ 2.499,00". */
export function formatPrice(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(cents))
  const euros = Math.floor(abs / 100)
  const rest = String(abs % 100).padStart(2, '0')
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sign}€ ${grouped},${rest}`
}

async function errorFrom(res: Response): Promise<Error> {
  let msg = `Request failed (${res.status})`
  try {
    const body = await res.json()
    if (body && typeof body.error === 'string') msg = body.error
  } catch {
    /* keep default message */
  }
  return new Error(msg)
}

export async function listParts(lowOnly = false): Promise<Part[]> {
  const res = await fetch(lowOnly ? '/api/parts?lowStock=true' : '/api/parts')
  if (!res.ok) throw await errorFrom(res)
  return (await res.json()) as Part[]
}

export async function adjustStock(id: string, delta: number, reason: string): Promise<Part> {
  const res = await fetch(`/api/parts/${encodeURIComponent(id)}/stock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ delta, reason }),
  })
  if (!res.ok) throw await errorFrom(res)
  return (await res.json()) as Part
}

export type PartInput = Omit<Part, 'id'>

export async function createPart(part: PartInput): Promise<Part> {
  const res = await fetch('/api/parts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(part),
  })
  if (!res.ok) throw await errorFrom(res)
  return (await res.json()) as Part
}

export async function updatePart(id: string, part: PartInput): Promise<Part> {
  const res = await fetch(`/api/parts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(part),
  })
  if (!res.ok) throw await errorFrom(res)
  return (await res.json()) as Part
}
