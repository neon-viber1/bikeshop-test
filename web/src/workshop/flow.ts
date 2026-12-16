import { statusLabel } from '../repairStatus'

export type Status = 'received' | 'diagnosed' | 'waiting_for_parts' | 'in_repair' | 'ready'

export const COLUMNS: { status: Status }[] = [
  { status: 'received' },
  { status: 'diagnosed' },
  { status: 'waiting_for_parts' },
  { status: 'in_repair' },
  { status: 'ready' },
]

// Mirrors the API status flow, limited to the statuses shown on the board.
const NEXT: Record<Status, Status[]> = {
  received: ['diagnosed'],
  diagnosed: ['waiting_for_parts', 'in_repair'],
  waiting_for_parts: ['in_repair'],
  in_repair: ['waiting_for_parts', 'ready'],
  ready: [],
}

export function canMove(from: Status, to: Status): boolean {
  return NEXT[from].includes(to)
}

export const isBoardStatus = (status: string): status is Status => COLUMNS.some((c) => c.status === status)

// Label of a status in the active language, also for statuses without a column (collected, cancelled).
export const labelOf = statusLabel
