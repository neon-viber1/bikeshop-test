<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { COLUMNS, canMove, isBoardStatus, labelOf, type Status } from '../workshop/flow'
import {
  getBike, getBikes, getCustomers, getMechanics, getRepairs, patchStatus, MoveError,
  type Bike, type Mechanic, type Repair,
} from '../workshop/api'

const repairs = ref<Repair[]>([])
const mechanics = ref<Mechanic[]>([])
const bikes = ref<Record<string, Bike>>({})
const customers = ref<Record<string, string>>({})
const loading = ref(true)
const loadError = ref('')
const filter = ref('all')
const dragging = ref<Repair | null>(null)
const pending = ref(new Set<string>())
const alertMessage = ref('')
const announcement = ref('')

const BOARD_STATUSES = COLUMNS.map((c) => c.status)

async function load() {
  loading.value = true
  loadError.value = ''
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
    loadError.value = 'The workshop board could not be loaded.'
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
  return b ? `${b.brand} ${b.model}` : 'Unknown bike'
}
const customerName = (r: Repair) => {
  const b = bikes.value[r.bikeId]
  return (b && customers.value[b.customerId]) || 'Unknown customer'
}
const mechanicName = (r: Repair) =>
  mechanics.value.find((m) => m.id === r.mechanicId)?.name ?? (r.mechanicId ? 'Unknown mechanic' : 'Unassigned')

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
  alertMessage.value = ''
  current.status = to
  if (refocus) focusCard(id)
  try {
    const updated = await patchStatus(id, to)
    const r = repairs.value.find((x) => x.id === id)
    if (r) Object.assign(r, updated)
    announcement.value = `${current.number} moved to ${labelOf(to)}`
  } catch (e) {
    const r = repairs.value.find((x) => x.id === id)
    // a refused stale move (412) carries the current repair: show where it really is
    const cur = e instanceof MoveError ? e.current : undefined
    const reason = e instanceof Error ? e.message : 'unknown error'
    alertMessage.value = `${current.number} could not be moved to ${labelOf(to)}: ${reason}`
    if (cur && !isBoardStatus(cur.status)) {
      // the repair left the board (collected or cancelled elsewhere): remove the card and say so
      repairs.value = repairs.value.filter((x) => x.id !== id)
      alertMessage.value += ` ${current.number} is now ${labelOf(cur.status).toLowerCase()} and is no longer on the board.`
      announcement.value = alertMessage.value
    } else {
      if (r) {
        r.status = (cur?.status as Status | undefined) ?? from
        if (cur) { r.mechanicId = cur.mechanicId; r.updatedAt = cur.updatedAt }
      }
      announcement.value = `${current.number} stayed in ${labelOf(r?.status ?? from)}. ${alertMessage.value}`
    }
    if (refocus) focusCard(id)
  } finally {
    pending.value.delete(id)
  }
}
</script>

<template>
  <h1>Workshop</h1>
  <p><RouterLink to="/workshop/check-in">Check in a bike</RouterLink></p>
  <p v-if="loading">Loading the board…</p>
  <div v-else-if="loadError" class="load-error" role="alert">
    {{ loadError }} <button type="button" @click="load">Retry</button>
  </div>
  <template v-else>
    <div class="toolbar">
      <label>Mechanic
        <select v-model="filter" aria-label="Mechanic" data-testid="mechanic-filter">
          <option value="all">All</option>
          <option value="unassigned">Unassigned</option>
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
          {{ col.label }}
          <span class="count" data-testid="count">{{ byStatus(col.status).length }}</span>
        </h2>
        <p v-if="dropState(col.status) === 'unavailable'" class="na">Not available</p>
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
            <span v-if="r.urgent" class="urgent" data-testid="urgent-badge">⚠ Urgent</span>
            <span class="bike">{{ bikeName(r) }}</span>
            <span class="customer">{{ customerName(r) }}</span>
            <span class="mechanic">{{ mechanicName(r) }}</span>
            <span class="moves">
              <button
                v-for="c in COLUMNS.filter((x) => canMove(r.status, x.status))"
                :key="c.status"
                type="button"
                :aria-label="`Move ${r.number} to ${c.label}`"
                @click="moveRepair(r.id, c.status, true)"
              >Move to {{ c.label }}</button>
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
