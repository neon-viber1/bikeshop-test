<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { COLUMNS, canMove, isBoardStatus, labelOf, type Status } from '../workshop/flow'
import { formatNumber, t } from '../i18n'
import {
  getBike, getBikes, getCustomers, getMechanics, getRepairs, patchStatus, MoveError,
  type Bike, type Mechanic, type Repair,
} from '../workshop/api'

const repairs = ref<Repair[]>([])
const mechanics = ref<Mechanic[]>([])
const bikes = ref<Record<string, Bike>>({})
const customers = ref<Record<string, string>>({})
const loading = ref(true)
const loadError = ref(false)
const filter = ref('all')
const dragging = ref<Repair | null>(null)
const pending = ref(new Set<string>())
// What happened to the last move, kept as data so the text follows the active language.
interface MoveNote { number: string; to: Status; reason: MoveReason; gone?: string; stayed?: string }
type MoveReason = { text: string } | { code: 'conflict' | 'unreachable' | 'answered'; status?: number } | { unknown: true }
const alertNote = ref<MoveNote | null>(null)
const announceNote = ref<{ kind: 'moved'; number: string; to: Status } | { kind: 'failed'; note: MoveNote } | null>(null)

const reasonText = (r: MoveReason) =>
  'text' in r ? r.text
    : 'code' in r ? (r.code === 'conflict' ? t('repair.conflict') : r.code === 'unreachable' ? t('workshop.reason.unreachable') : t('workshop.reason.answered', { status: r.status ?? '' }))
      : t('workshop.reason.unknown')
const noteText = (n: MoveNote) => {
  let text = t('workshop.moveFailed', { number: n.number, to: labelOf(n.to), reason: reasonText(n.reason) })
  if (n.gone) text += ' ' + t('workshop.leftBoard', { number: n.number, status: labelOf(n.gone).toLowerCase() })
  return text
}
const alertMessage = computed(() => (alertNote.value ? noteText(alertNote.value) : ''))
const announcement = computed(() => {
  const a = announceNote.value
  if (!a) return ''
  if (a.kind === 'moved') return t('workshop.moved', { number: a.number, to: labelOf(a.to) })
  const n = a.note
  return n.gone ? noteText(n) : t('workshop.stayed', { number: n.number, status: labelOf(n.stayed ?? ''), message: noteText(n) })
})

const BOARD_STATUSES = COLUMNS.map((c) => c.status)

async function load() {
  loading.value = true
  loadError.value = false
  try {
    const [r, m, b, c] = await Promise.all([
      getRepairs(BOARD_STATUSES), getMechanics(), getBikes(), getCustomers(),
    ])
    const bikeMap: Record<string, Bike> = {}
    for (const bike of b) bikeMap[bike.id] = bike
    for (const id of new Set(r.map((x) => x.bikeId))) {
      if (!bikeMap[id]) bikeMap[id] = await getBike(id)
    }
    bikes.value = bikeMap
    customers.value = Object.fromEntries(c.map((x) => [x.id, x.name]))
    mechanics.value = m
    repairs.value = r
  } catch (e) {
    loadError.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)

const visible = computed(() =>
  repairs.value.filter((r) =>
    filter.value === 'all' ? true : filter.value === 'unassigned' ? !r.mechanicId : r.mechanicId === filter.value,
  ),
)
const byStatus = (s: Status) => visible.value.filter((r) => r.status === s)

const bikeName = (r: Repair) => {
  const b = bikes.value[r.bikeId]
  return b ? `${b.brand} ${b.model}` : t('workshop.unknownBike')
}
const customerName = (r: Repair) => {
  const b = bikes.value[r.bikeId]
  return (b && customers.value[b.customerId]) || t('workshop.unknownCustomer')
}
const mechanicName = (r: Repair) =>
  mechanics.value.find((m) => m.id === r.mechanicId)?.name ?? (r.mechanicId ? t('workshop.unknownMechanic') : t('common.unassigned'))

const dropState = (s: Status) =>
  !dragging.value ? undefined : canMove(dragging.value.status, s) ? 'available' : 'unavailable'

function onDragStart(e: DragEvent, r: Repair) {
  if (pending.value.has(r.id)) { e.preventDefault(); return }
  dragging.value = r
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', r.id)
  }
}
const onDragEnd = () => { dragging.value = null }
function onDragOver(e: DragEvent, s: Status) {
  if (dragging.value && canMove(dragging.value.status, s)) {
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  }
}
function onDrop(e: DragEvent, s: Status) {
  const r = dragging.value
  dragging.value = null
  if (!r || !canMove(r.status, s)) return
  e.preventDefault()
  moveRepair(r.id, s)
}

async function focusCard(id: string) {
  await nextTick()
  document.querySelector<HTMLElement>(`[data-repair-id="${id}"]`)?.focus()
}

async function moveRepair(id: string, to: Status, refocus = false) {
  const current = repairs.value.find((r) => r.id === id)
  if (!current || pending.value.has(id) || !canMove(current.status, to)) return
  const from = current.status
  pending.value.add(id)
  alertNote.value = null
  current.status = to
  if (refocus) focusCard(id)
  try {
    const updated = await patchStatus(id, to)
    const r = repairs.value.find((x) => x.id === id)
    if (r) Object.assign(r, updated)
    announceNote.value = { kind: 'moved', number: current.number, to }
  } catch (e) {
    const r = repairs.value.find((x) => x.id === id)
    // a refused stale move (412) carries the current repair: show where it really is
    const cur = e instanceof MoveError ? e.current : undefined
    const reason: MoveReason = e instanceof MoveError && e.code ? { code: e.code, status: e.httpStatus } : e instanceof Error ? { text: e.message } : { unknown: true }
    const note: MoveNote = { number: current.number, to, reason }
    alertNote.value = note
    if (cur && !isBoardStatus(cur.status)) {
      // the repair left the board (collected or cancelled elsewhere): remove the card and say so
      repairs.value = repairs.value.filter((x) => x.id !== id)
      note.gone = cur.status
    } else if (r) {
      r.status = (cur?.status as Status | undefined) ?? from
      if (cur) { r.mechanicId = cur.mechanicId; r.updatedAt = cur.updatedAt }
      note.stayed = r.status
    } else {
      note.stayed = from
    }
    announceNote.value = { kind: 'failed', note }
    if (refocus) focusCard(id)
  } finally {
    pending.value.delete(id)
  }
}
</script>

<template>
  <h1>{{ t('workshop.title') }}</h1>
  <p><RouterLink to="/workshop/check-in">{{ t('checkin.title') }}</RouterLink></p>
  <p v-if="loading">{{ t('workshop.loading') }}</p>
  <div v-else-if="loadError" class="load-error" role="alert">
    {{ t('workshop.loadError') }} <button type="button" @click="load">{{ t('common.retry') }}</button>
  </div>
  <template v-else>
    <div class="toolbar">
      <label>{{ t('workshop.mechanic') }}
        <select v-model="filter" :aria-label="t('workshop.mechanic')" data-testid="mechanic-filter">
          <option value="all">{{ t('workshop.all') }}</option>
          <option value="unassigned">{{ t('common.unassigned') }}</option>
          <option v-for="m in mechanics" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
      </label>
    </div>

    <div v-if="alertMessage" role="alert" class="move-alert" data-testid="move-alert">{{ alertMessage }}</div>

    <div class="board">
      <section
        v-for="col in COLUMNS"
        :key="col.status"
        class="column"
        :class="{ unavailable: dropState(col.status) === 'unavailable', available: dropState(col.status) === 'available' }"
        :data-testid="`column-${col.status}`"
        :data-drop="dropState(col.status)"
        :aria-disabled="dropState(col.status) === 'unavailable' ? 'true' : undefined"
        :aria-labelledby="`h-${col.status}`"
        @dragover="onDragOver($event, col.status)"
        @drop="onDrop($event, col.status)"
      >
        <h2 :id="`h-${col.status}`">
          {{ labelOf(col.status) }}
          <span class="count" data-testid="count">{{ formatNumber(byStatus(col.status).length) }}</span>
        </h2>
        <p v-if="dropState(col.status) === 'unavailable'" class="na">{{ t('workshop.notAvailable') }}</p>
        <ul>
          <li
            v-for="r in byStatus(col.status)"
            :key="r.id"
            class="card"
            :class="{ pending: pending.has(r.id) }"
            :data-testid="`card-${r.number}`"
            :data-repair-id="r.id"
            tabindex="0"
            draggable="true"
            @dragstart="onDragStart($event, r)"
            @dragend="onDragEnd"
          >
            <strong class="number"><RouterLink :to="`/repairs/${r.id}`" draggable="false">{{ r.number }}</RouterLink></strong>
            <span v-if="r.urgent" class="urgent" data-testid="urgent-badge">⚠ {{ t('urgent.badge') }}</span>
            <span class="bike">{{ bikeName(r) }}</span>
            <span class="customer">{{ customerName(r) }}</span>
            <span class="mechanic">{{ mechanicName(r) }}</span>
            <span class="moves">
              <button
                v-for="c in COLUMNS.filter((x) => canMove(r.status, x.status))"
                :key="c.status"
                type="button"
                :aria-label="t('workshop.moveLabel', { number: r.number, to: labelOf(c.status) })"
                @click="moveRepair(r.id, c.status, true)"
              >{{ t('workshop.moveTo', { to: labelOf(c.status) }) }}</button>
            </span>
          </li>
        </ul>
      </section>
    </div>
  </template>

  <div class="sr-only" role="status" aria-live="polite" data-testid="live-region">{{ announcement }}</div>
</template>

<style scoped>
.toolbar { margin-bottom: 1rem; }
.board { display: flex; gap: 1rem; overflow-x: auto; align-items: flex-start; }
.column { flex: 1 0 14rem; background: #f1f3f6; border-radius: 6px; padding: 0.5rem 0.75rem; min-height: 8rem; border: 2px solid transparent; }
.column h2 { font-size: 1rem; display: flex; justify-content: space-between; margin: 0.25rem 0 0.5rem; }
.count { background: #1b2a41; color: #fff; border-radius: 999px; padding: 0 0.6rem; }
.column.available { border-color: #2e7d32; border-style: dashed; }
.column.unavailable { opacity: 0.45; cursor: not-allowed; background: repeating-linear-gradient(45deg, #eee, #eee 8px, #e0e0e0 8px, #e0e0e0 16px); }
.na { margin: 0 0 0.5rem; font-style: italic; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
.card { display: grid; gap: 0.15rem; background: #fff; border: 1px solid #c8ccd4; border-radius: 6px; padding: 0.5rem; cursor: grab; }
.card:focus-visible { outline: 3px solid #1a73e8; outline-offset: 2px; }
.card.pending { opacity: 0.7; }
.urgent { color: #7a1410; background: #fdecea; border: 1px solid #b3261e; border-radius: 4px; padding: 0 0.4rem; font-weight: bold; justify-self: start; }
.moves { display: flex; flex-wrap: wrap; gap: 0.25rem; margin-top: 0.25rem; }
.moves button:focus-visible, select:focus-visible { outline: 3px solid #1a73e8; outline-offset: 2px; }
.move-alert, .load-error { background: #fdecea; border: 1px solid #b3261e; color: #7a1410; padding: 0.5rem 0.75rem; border-radius: 6px; margin-bottom: 1rem; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
