import type { RepairWithHistory } from './api'
import { formatMoney, t } from './i18n'
import { actionLabel, nextStatuses, statusLabel } from './repairStatus'

/** Plain-words lines about what differs between the repair as the page showed it and its current state. */
export function describeRepairChanges(before: RepairWithHistory, current: RepairWithHistory): string[] {
  const lines: string[] = []
  if (before.status !== current.status) {
    lines.push(t('change.status', { from: statusLabel(before.status), to: statusLabel(current.status) }))
  }
  const old = new Map(before.parts.map((p) => [p.id, p]))
  const now = new Map(current.parts.map((p) => [p.id, p]))
  for (const p of current.parts) {
    const o = old.get(p.id)
    if (!o) lines.push(t('change.partAdded', { name: p.name, quantity: p.quantity }))
    else if (o.quantity !== p.quantity) lines.push(t('change.quantity', { name: p.name, from: o.quantity, to: p.quantity }))
  }
  for (const p of before.parts) {
    if (!now.has(p.id)) lines.push(t('change.partRemoved', { name: p.name }))
  }
  if (before.labour.minutes !== current.labour.minutes) {
    lines.push(t('change.labour', { from: before.labour.minutes, to: current.labour.minutes }))
  }
  if (before.totals.totalCents !== current.totals.totalCents) {
    lines.push(t('change.total', { from: formatMoney(before.totals.totalCents), to: formatMoney(current.totals.totalCents) }))
  }
  return lines
}

/** Extra line when the status the user asked for is no longer possible. */
export function describeUnavailable(current: RepairWithHistory, wanted: string): string[] {
  return nextStatuses(current.status).includes(wanted) ? [] : [t('change.unavailable', { action: actionLabel(wanted) })]
}
