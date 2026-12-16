import type { RepairWithHistory } from './api'
import { statusLabel } from './repairStatus'

const euro = (cents: number) => '€' + (cents / 100).toFixed(2)

/** Plain-words lines about what differs between the repair as the page showed it and its current state. */
export function describeRepairChanges(before: RepairWithHistory, current: RepairWithHistory): string[] {
  const lines: string[] = []
  if (before.status !== current.status) {
    lines.push(`Status: ${statusLabel(before.status)} → ${statusLabel(current.status)}`)
  }
  const old = new Map(before.parts.map((p) => [p.id, p]))
  const now = new Map(current.parts.map((p) => [p.id, p]))
  for (const p of current.parts) {
    const o = old.get(p.id)
    if (!o) lines.push(`Part added: ${p.name} × ${p.quantity}`)
    else if (o.quantity !== p.quantity) lines.push(`Quantity of ${p.name}: ${o.quantity} → ${p.quantity}`)
  }
  for (const p of before.parts) {
    if (!now.has(p.id)) lines.push(`Part removed: ${p.name}`)
  }
  if (before.labour.minutes !== current.labour.minutes) {
    lines.push(`Labour: ${before.labour.minutes} min → ${current.labour.minutes} min`)
  }
  if (before.totals.totalCents !== current.totals.totalCents) {
    lines.push(`Total: ${euro(before.totals.totalCents)} → ${euro(current.totals.totalCents)}`)
  }
  return lines
}
