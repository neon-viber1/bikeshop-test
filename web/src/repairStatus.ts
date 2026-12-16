export type RepairStatus =
  | 'received'
  | 'diagnosed'
  | 'waiting_for_parts'
  | 'in_repair'
  | 'ready'
  | 'collected'
  | 'cancelled'

export const statusLabels: Record<string, string> = {
  received: 'Received',
  diagnosed: 'Diagnosed',
  waiting_for_parts: 'Waiting for parts',
  in_repair: 'In repair',
  ready: 'Ready',
  collected: 'Collected',
  cancelled: 'Cancelled',
}

export function statusLabel(status: string): string {
  return statusLabels[status] ?? status
}

const next: Record<string, string[]> = {
  received: ['diagnosed'],
  diagnosed: ['waiting_for_parts', 'in_repair'],
  waiting_for_parts: ['in_repair'],
  in_repair: ['waiting_for_parts', 'ready'],
  ready: ['collected'],
  collected: [],
  cancelled: [],
}

/** Mirrors the API transition table (api/store.go allowedNext). */
export function nextStatuses(status: string): string[] {
  const base = next[status]
  if (!base) return []
  return status === 'collected' || status === 'cancelled' ? [] : [...base, 'cancelled']
}

export function actionLabel(status: string): string {
  return status === 'cancelled' ? 'Cancel repair' : `Mark as ${statusLabel(status)}`
}
