<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { t } from '../i18n'
import {
  ApiError, getPlanning, listRepairs, planRepair,
  type PlanningCell, type PlanningWeek, type Repair,
} from '../api'

const route = useRoute()
const router = useRouter()

const week = ref<PlanningWeek | null>(null)
const repairs = ref<Repair[]>([])
const loading = ref(true)
const loadError = ref('')
const error = ref('')
const notice = ref('')
const busy = ref(false)

const repairId = ref('')
const mechanicId = ref('')
const date = ref('')
const hours = ref('')

const CAPACITY = 8
const weekParam = computed(() => (typeof route.query.week === 'string' ? route.query.week : ''))

// plain calendar date arithmetic (no time zones involved)
function shiftDate(d: string, days: number): string {
  const [y, m, day] = d.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, day + days))
  return t.toISOString().slice(0, 10)
}

let loadSeq = 0
async function load() {
  const my = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const [w, r] = await Promise.all([getPlanning(weekParam.value || undefined), listRepairs()])
    if (my !== loadSeq) return // a newer request is running: ignore this older answer
    week.value = w
    repairs.value = r.filter((x) => x.status !== 'collected' && x.status !== 'cancelled')
    if (!w.days.some((d) => d.date === date.value && d.open)) date.value = w.days.find((d) => d.open)?.date ?? ''
    if (!mechanicId.value && w.mechanics.length) mechanicId.value = w.mechanics[0].id
  } catch (e) {
    if (my !== loadSeq) return
    loadError.value = e instanceof ApiError && e.status === 400 ? t('planning.badWeek') : t('planning.loadFailed')
  } finally {
    if (my === loadSeq) loading.value = false
  }
}
onMounted(load)
watch(weekParam, load)

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && shiftDate(d, 0) === d

// Monday of the current week, by the workshop's calendar (Europe/Amsterdam)
function currentMonday(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date())
  const [y, m, d] = today.split('-').map(Number)
  return shiftDate(today, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7))
}

// The week asked for last. It is set at once, because the route and the
// response both arrive later than a second quick click; the route only
// takes over (Back/Forward, typed URL) when no navigation of ours is pending.
let requested = ''
let pending = 0
const go = (w: string | null, base = w ?? currentMonday()) => {
  requested = base
  pending++
  return router.push({ path: '/planning', query: w ? { week: w } : {} }).finally(() => { pending-- })
}
watch(weekParam, (w) => { if (!pending) requested = w })
// step from the week that was asked for, not from the one on screen; an
// unreadable ?week= falls back to the loaded week or this week
const stepBase = () => [requested, weekParam.value, week.value?.weekStart ?? ''].find((d) => d && isDate(d)) ?? currentMonday()
const prevWeek = () => go(shiftDate(stepBase(), -7))
const nextWeek = () => go(shiftDate(stepBase(), 7))
const thisWeek = () => go(null)

const openDays = computed(() => week.value?.days.filter((d) => d.open) ?? [])
const dayLabel = (d: { weekday: string; date: string }) => `${d.weekday} ${d.date}`
const hrs = (n: number) => String(Math.round(n * 100) / 100)

function cellOf(mid: string, d: string): PlanningCell | undefined {
  return week.value?.mechanics.find((m) => m.id === mid)?.days.find((c) => c.date === d)
}
const repairLabel = (r: Repair) => `${r.number} – ${r.description}${r.urgent ? ` (${t('urgent.badge')})` : ''}`

function planHere(mid: string, d: string) {
  mechanicId.value = mid
  date.value = d
}

async function submit() {
  error.value = ''
  notice.value = ''
  const h = Number(hours.value.replace(',', '.'))
  if (!repairId.value) { error.value = t('planning.errNoRepair'); return }
  if (!mechanicId.value || !date.value) { error.value = t('planning.errNoSlot'); return }
  if (!hours.value.trim() || !Number.isFinite(h) || h <= 0) { error.value = t('planning.errHours'); return }
  if (busy.value) return
  busy.value = true
  try {
    const r = await planRepair(repairId.value, mechanicId.value, date.value, h)
    const mech = week.value?.mechanics.find((m) => m.id === mechanicId.value)?.name ?? mechanicId.value
    notice.value = t('planning.planned', { number: r.number, mechanic: mech, date: date.value, hours: hrs(h) })
    hours.value = ''
    repairId.value = ''
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 412
      ? t('planning.conflict')
      : e instanceof Error ? e.message : t('planning.planFailed')
  } finally {
    busy.value = false
  }
  try { await load() } catch { /* keep current view */ }
}
</script>

<template>
  <h1>{{ t('planning.title') }}</h1>
  <div class="weeknav" role="group" :aria-label="t('planning.weekGroup')">
    <button type="button" data-testid="week-prev" @click="prevWeek">{{ t('planning.prev') }}</button>
    <button type="button" data-testid="week-today" @click="thisWeek">{{ t('planning.today') }}</button>
    <button type="button" data-testid="week-next" @click="nextWeek">{{ t('planning.next') }}</button>
    <span v-if="week" data-testid="week-label">{{ t('planning.weekOf', { date: week.weekStart }) }}</span>
  </div>

  <p v-if="loading && !week">{{ t('planning.loading') }}</p>
  <div v-else-if="loadError" role="alert" class="err-box">{{ loadError }} <button type="button" @click="load">{{ t('common.retry') }}</button></div>
  <template v-else-if="week">
    <form class="plan-form" data-testid="plan-form" @submit.prevent="submit">
      <h2>{{ t('planning.planARepair') }}</h2>
      <label>{{ t('planning.repair') }}
        <select v-model="repairId" data-testid="plan-repair-select">
          <option value="">{{ t('planning.chooseRepair') }}</option>
          <option v-for="r in repairs" :key="r.id" :value="r.id">{{ repairLabel(r) }}</option>
        </select>
      </label>
      <label>{{ t('planning.mechanic') }}
        <select v-model="mechanicId" data-testid="plan-mechanic">
          <option v-for="m in week.mechanics" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select>
      </label>
      <label>{{ t('planning.day') }}
        <select v-model="date" data-testid="plan-day">
          <option v-for="d in openDays" :key="d.date" :value="d.date">{{ dayLabel(d) }}</option>
        </select>
      </label>
      <label>{{ t('planning.hours') }}
        <input v-model="hours" type="text" inputmode="decimal" size="4" data-testid="plan-hours" />
      </label>
      <button type="submit" data-testid="plan-submit" :disabled="busy">{{ t('planning.plan') }}</button>
    </form>
    <p v-if="error" role="alert" class="err-box" data-testid="planning-error">{{ error }}</p>
    <p v-if="notice" role="status" class="ok-box" data-testid="planning-notice">{{ notice }}</p>

    <table class="grid" data-testid="planning-grid">
      <caption class="sr-only">{{ t('planning.caption') }}</caption>
      <thead>
        <tr>
          <th scope="col">{{ t('planning.mechanic') }}</th>
          <th v-for="d in week.days" :key="d.date" scope="col" :data-testid="`planning-day-${d.date}`">
            {{ d.weekday }}<br /><small>{{ d.date }}</small>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="m in week.mechanics" :key="m.id">
          <th scope="row">{{ m.name }}</th>
          <td
            v-for="d in week.days"
            :key="d.date"
            :class="{ closed: !d.open, over: cellOf(m.id, d.date)?.overBooked }"
            :data-testid="`planning-cell-${m.id}-${d.date}`"
          >
            <template v-if="!d.open">
              <strong>{{ t('planning.closed') }}</strong>
              <small class="reason">{{ d.closedReason }}</small>
            </template>
            <template v-else-if="cellOf(m.id, d.date)">
              <span class="hours" data-testid="cell-hours">{{ t('planning.load', { planned: hrs(cellOf(m.id, d.date)!.plannedHours), capacity: CAPACITY }) }}</span>
              <strong v-if="cellOf(m.id, d.date)!.overBooked" class="over-text" data-testid="cell-over">
                ⚠ {{ t('planning.overBooked', { hours: hrs(cellOf(m.id, d.date)!.plannedHours) }) }}
              </strong>
              <ul>
                <li v-for="e in cellOf(m.id, d.date)!.entries" :key="e.repairId" data-testid="cell-entry">
                  <router-link :to="`/repairs/${e.repairId}`">{{ e.number }}</router-link>
                  {{ t('planning.hoursUnit', { hours: hrs(e.hours) }) }}
                  <span v-if="e.urgent" class="urgent" data-testid="urgent-badge">⚠ {{ t('urgent.badge') }}</span>
                </li>
              </ul>
              <button type="button" class="here" :aria-label="t('planning.planOn', { mechanic: m.name, date: d.date })" @click="planHere(m.id, d.date)">{{ t('planning.planHere') }}</button>
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </template>
</template>

<style scoped>
.weeknav { display: flex; gap: 0.5rem; align-items: center; margin-bottom: 1rem; }
.plan-form { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: flex-end; margin-bottom: 1rem; }
.plan-form h2 { flex-basis: 100%; margin: 0; font-size: 1.1rem; }
.plan-form label { display: grid; gap: 0.15rem; }
.grid { border-collapse: collapse; width: 100%; table-layout: fixed; }
.grid th, .grid td { border: 1px solid #c8ccd4; padding: 0.4rem; vertical-align: top; text-align: left; }
.grid td.closed { background: repeating-linear-gradient(45deg, #eee, #eee 8px, #e0e0e0 8px, #e0e0e0 16px); }
.grid td.over { background: #fdecea; }
.grid ul { list-style: none; margin: 0.25rem 0; padding: 0; }
.reason { display: block; }
.hours { display: block; font-weight: 600; }
.over-text { display: block; color: #7a1410; }
.urgent { color: #7a1410; background: #fdecea; border: 1px solid #b3261e; border-radius: 4px; padding: 0 0.3rem; font-weight: bold; font-size: 0.85rem; }
.err-box { background: #fdecea; border: 1px solid #b3261e; color: #7a1410; padding: 0.5rem 0.75rem; border-radius: 6px; }
.ok-box { background: #e8f5e9; border: 1px solid #2e7d32; padding: 0.5rem 0.75rem; border-radius: 6px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
