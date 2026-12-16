import { describe, expect, it } from 'vitest'
import type { RepairWithHistory } from './api'
import { describeRepairChanges } from './repairChanges'

const line = (id: string, name: string, quantity: number) =>
  ({ id, partId: 'p' + id, sku: 'S' + id, name, unitPriceCents: 100, quantity, lineTotalCents: 100 * quantity })
const repair = (o: Partial<RepairWithHistory> = {}): RepairWithHistory => ({
  id: 'r1', number: 'R-0001', bikeId: 'b', description: 'd', status: 'received', mechanicId: 'm',
  createdAt: '', updatedAt: '', history: [], parts: [], labour: { minutes: 0, rateCents: 6000, totalCents: 0 },
  totals: { partsCents: 0, labourCents: 0, totalCents: 0 }, ...o,
})

describe('describeRepairChanges', () => {
  it('reports a status change', () => {
    expect(describeRepairChanges(repair(), repair({ status: 'diagnosed' }))).toEqual(['Status: Received → Diagnosed'])
  })
  it('reports parts added, removed and changed', () => {
    const before = repair({ parts: [line('1', 'Chain', 1), line('2', 'Tyre', 2)] })
    const cur = repair({ parts: [line('1', 'Chain', 3), line('3', 'Bell', 1)] })
    expect(describeRepairChanges(before, cur)).toEqual([
      'Quantity of Chain: 1 → 3', 'Part added: Bell × 1', 'Part removed: Tyre',
    ])
  })
  it('reports labour and total in euros', () => {
    const cur = repair({ labour: { minutes: 15, rateCents: 6000, totalCents: 1500 }, totals: { partsCents: 0, labourCents: 1500, totalCents: 1500 } })
    expect(describeRepairChanges(repair(), cur)).toEqual(['Labour: 0 min → 15 min', 'Total: €0.00 → €15.00'])
  })
  it('returns nothing when nothing visible differs', () => {
    expect(describeRepairChanges(repair(), repair({ updatedAt: 'later' }))).toEqual([])
  })
})
