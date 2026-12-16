export type Status = 'received' | 'diagnosed' | 'waiting_for_parts' | 'in_repair' | 'ready'

export const COLUMNS: { status: Status; label: string }[] = [
  { status: 'received', label: 'Received' },
  { status: 'diagnosed', label: 'Diagnosed' },
  { status: 'waiting_for_parts', label: 'Waiting for parts' },
  { status: 'in_repair', label: 'In repair' },
  { status: 'ready', label: 'Ready' },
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

export function labelOf(status: Status): string {
  return COLUMNS.find((c) => c.status === status)!.label
}
