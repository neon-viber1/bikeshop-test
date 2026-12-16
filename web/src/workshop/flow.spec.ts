import { describe, it, expect } from 'vitest'
import { COLUMNS, canMove } from './flow'

const allowed: Record<string, string[]> = {
  received: ['diagnosed'],
  diagnosed: ['waiting_for_parts', 'in_repair'],
  waiting_for_parts: ['in_repair'],
  in_repair: ['waiting_for_parts', 'ready'],
  ready: [],
}

describe('canMove', () => {
  for (const from of COLUMNS) {
    for (const to of COLUMNS) {
      const expected = allowed[from.status].includes(to.status)
      it(`${from.status} -> ${to.status} is ${expected ? 'allowed' : 'refused'}`, () => {
        expect(canMove(from.status, to.status)).toBe(expected)
      })
    }
  }
})
