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

export const isBoardStatus = (status: string): status is Status => COLUMNS.some((c) => c.status === status)

// Label of a status; statuses without a column (collected, cancelled) get a readable fallback.
export function labelOf(status: string): string {
  const label = COLUMNS.find((c) => c.status === status)?.label
  if (label) return label
  const text = status.replace(/_/g, ' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
