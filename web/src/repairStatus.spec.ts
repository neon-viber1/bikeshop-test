import { describe, expect, it } from 'vitest'
import { nextStatuses } from './repairStatus'

describe('nextStatuses', () => {
  const table: Record<string, string[]> = {
    received: ['diagnosed', 'cancelled'],
    diagnosed: ['waiting_for_parts', 'in_repair', 'cancelled'],
    waiting_for_parts: ['in_repair', 'cancelled'],
    in_repair: ['waiting_for_parts', 'ready', 'cancelled'],
    ready: ['collected', 'cancelled'],
    collected: [],
    cancelled: [],
  }
  for (const [from, to] of Object.entries(table)) {
    it(`${from} -> ${to.join(', ') || 'none'}`, () => expect(nextStatuses(from)).toEqual(to))
  }
})
