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

describe('labelOf', () => {
  it('labels columns and tolerates statuses without a column', async () => {
    const { labelOf } = await import('./flow')
    expect(labelOf('in_repair')).toBe('In repair')
    expect(labelOf('cancelled')).toBe('Cancelled')
    expect(labelOf('waiting_for_parts')).toBe('Waiting for parts')
    expect(labelOf('something_else')).toBe('something_else')
  })
})
