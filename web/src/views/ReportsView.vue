<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

interface Week { start: string; end: string; repairs: number; averageDays: number | null }
interface Step { status: string; averageDays: number; longest: boolean }
interface Report { timezone: string; weeks: Week[]; steps: Step[]; totalRepairs: number; longestStatus: string | null }

const report = ref<Report | null>(null)
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/reports/turnaround')
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`)
    report.value = body
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load the report'
  } finally {
    loading.value = false
  }
}
onMounted(load)

const stepLabels: Record<string, string> = {
  received: 'Received', diagnosed: 'Diagnosed', waiting_for_parts: 'Waiting for parts', in_repair: 'In repair',
}
const label = (s: string) => stepLabels[s] ?? s
const fmt = (n: number) => n.toFixed(1)
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dateLabel = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${monthNames[m - 1]} ${d}`
}

// chart geometry
const W = 720, H = 300, L = 44, R = 12, T = 24, B = 40
const plotW = W - L - R, plotH = H - T - B
const tickStep = computed(() => {
  const max = Math.max(0, ...(report.value?.weeks ?? []).map((w) => w.averageDays ?? 0))
  return max <= 2 ? 0.5 : max <= 5 ? 1 : max <= 10 ? 2 : 5
})
const niceMax = computed(() => {
  const max = Math.max(0, ...(report.value?.weeks ?? []).map((w) => w.averageDays ?? 0))
  return max <= 0 ? 1 : Math.ceil(max / tickStep.value) * tickStep.value
})
const ticks = computed(() =>
  Array.from({ length: Math.round(niceMax.value / tickStep.value) + 1 }, (_, i) => i * tickStep.value))
const y = (v: number) => T + plotH - (v / niceMax.value) * plotH
const slot = computed(() => plotW / (report.value?.weeks.length || 12))
const barW = computed(() => slot.value * 0.6)
const x = (i: number) => L + slot.value * i + (slot.value - barW.value) / 2

const maxStep = computed(() => Math.max(0.0001, ...(report.value?.steps ?? []).map((s) => s.averageDays)))
const chartLabel = computed(() => 'Average turnaround in days per week, last 12 weeks')
</script>

<template>
  <section class="reports">
    <h1>Reports</h1>
    <p v-if="loading" role="status">Loading report…</p>
    <p v-else-if="error" role="alert" data-testid="report-error">
      {{ error }} <button type="button" @click="load">Retry</button>
    </p>
    <p v-else-if="report && report.totalRepairs === 0" data-testid="report-empty" class="empty">
      No repairs became ready in the last 12 weeks yet.
    </p>
    <template v-else-if="report">
      <section aria-labelledby="turnaround-heading" class="card">
        <h2 id="turnaround-heading">Turnaround per week</h2>
        <p class="sub">Working days of 24 h, Europe/Amsterdam; Sundays and winter Saturdays excluded.</p>
        <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="chartLabel" class="chart" data-testid="turnaround-chart">
          <g v-for="t in ticks" :key="t">
            <line :x1="L" :x2="W - R" :y1="y(t)" :y2="y(t)" class="grid" />
            <text :x="L - 8" :y="y(t) + 4" text-anchor="end" class="axis">{{ fmt(t) }}</text>
          </g>
          <text :x="12" :y="T + plotH / 2" class="axis" text-anchor="middle" :transform="`rotate(-90 12 ${T + plotH / 2})`">Days</text>
          <g v-for="(w, i) in report.weeks" :key="w.start" data-testid="week-bar" :data-week="w.start">
            <template v-if="w.averageDays !== null">
              <rect :x="x(i)" :y="y(w.averageDays)" :width="barW" :height="Math.max(0, T + plotH - y(w.averageDays))" rx="3" class="bar" />
              <text :x="x(i) + barW / 2" :y="y(w.averageDays) - 6" text-anchor="middle" class="value" data-testid="week-value">{{ fmt(w.averageDays) }}</text>
            </template>
            <text v-else :x="x(i) + barW / 2" :y="T + plotH - 8" text-anchor="middle" class="nodata" data-testid="week-nodata">No data</text>
            <text :x="x(i) + barW / 2" :y="H - 18" text-anchor="middle" class="axis">{{ dateLabel(w.start) }}</text>
          </g>
        </svg>
        <table class="data">
          <caption class="sr-only">Turnaround per week</caption>
          <thead><tr><th scope="col">Week of</th><th scope="col">Repairs</th><th scope="col">Average days</th></tr></thead>
          <tbody>
            <tr v-for="w in report.weeks" :key="w.start">
              <td>{{ dateLabel(w.start) }}</td><td>{{ w.repairs }}</td>
              <td>{{ w.averageDays === null ? 'No data' : fmt(w.averageDays) }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="steps-heading" class="card">
        <h2 id="steps-heading">Time per step</h2>
        <p class="sub">Average days per repair in each status between received and ready, over {{ report.totalRepairs }} repair{{ report.totalRepairs === 1 ? '' : 's' }}.</p>
        <ul class="steps">
          <li v-for="s in report.steps" :key="s.status" data-testid="step-row" :class="{ longest: s.longest }">
            <span class="step-name">{{ label(s.status) }}</span>
            <span class="track"><span class="fill" :style="{ width: (s.averageDays / maxStep) * 100 + '%' }"></span></span>
            <span class="step-val">{{ fmt(s.averageDays) }} days</span>
            <span class="tag"><span v-if="s.longest" class="longest-badge" data-testid="longest-step">Longest</span></span>
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>

<style scoped>
.reports { max-width: 60rem; margin: 0 auto; color: #1b2a41; }
.card { background: #fff; border: 1px solid #d8dee9; border-radius: 8px; padding: 1rem 1.25rem; margin-bottom: 1.5rem; }
.card h2 { margin: 0 0 0.25rem; font-size: 1.15rem; }
.sub { margin: 0 0 1rem; color: #4a5568; font-size: 0.9rem; }
.empty { padding: 2rem; text-align: center; background: #f4f6fa; border-radius: 8px; }
.chart { width: 100%; height: auto; }
.grid { stroke: #e2e8f0; stroke-width: 1; }
.axis { fill: #4a5568; font-size: 11px; }
.bar { fill: #2b6cb0; }
.value { fill: #1b2a41; font-size: 12px; font-weight: 600; }
.nodata { fill: #4a5568; font-size: 9px; font-style: italic; }
.data { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; }
.steps li { display: grid; grid-template-columns: 9rem 1fr 6rem 6rem; align-items: center; gap: 0.75rem; }
.track { background: #edf2f7; border-radius: 4px; height: 1rem; overflow: hidden; }
.fill { display: block; height: 100%; background: #718096; border-radius: 4px; }
.longest .fill { background: #c05621; }
.longest .step-name, .longest .step-val { font-weight: 700; }
.step-val { text-align: right; font-variant-numeric: tabular-nums; }
.longest-badge { background: #c05621; color: #fff; border-radius: 999px; padding: 0.1rem 0.6rem; font-size: 0.8rem; font-weight: 700; }
</style>
