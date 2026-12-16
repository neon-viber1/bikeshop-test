import { t, type MessageKey } from './i18n'

export type RepairStatus =
  | 'received'
  | 'diagnosed'
  | 'waiting_for_parts'
  | 'in_repair'
  | 'ready'
  | 'collected'
  | 'cancelled'

export const STATUSES: RepairStatus[] = ['received', 'diagnosed', 'waiting_for_parts', 'in_repair', 'ready', 'collected', 'cancelled']

/** The status in the active language; an unknown status is shown as it is. */
export function statusLabel(status: string): string {
  return (STATUSES as string[]).includes(status) ? t(`status.${status}` as MessageKey) : status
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
  return status === 'cancelled' ? t('repair.action.cancel') : t('repair.action.markAs', { status: statusLabel(status) })
}
