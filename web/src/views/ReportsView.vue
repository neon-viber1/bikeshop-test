<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { failure, formatDecimal, formatDayMonth, formatNumber, msg, t, type Msg, type MessageKey } from '../i18n'

interface Week { start: string; end: string; repairs: number; averageDays: number | null }
interface Step { status: string; averageDays: number; longest: boolean }
interface Report { timezone: string; weeks: Week[]; steps: Step[]; totalRepairs: number; longestStatus: string | null }

const report = ref<Report | null>(null)
const loading = ref(true)
const error = ref<Msg | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
    const res = await fetch('/api/reports/turnaround')
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw body.error ? new Error(body.error) : Object.assign(new Error(''), { status: res.status })
    report.value = body
  } catch (e) {
    error.value = e instanceof Error && !e.message && 'status' in e
      ? { key: 'reports.error.request', params: { status: String(e.status) } }
      : failure(e, 'reports.error.load')
  } finally {
    loading.value = false
  }
}
onMounted(load)

const label = (s: string) => (['received', 'diagnosed', 'waiting_for_parts', 'in_repair'].includes(s) ? t(`status.${s}` as MessageKey) : s)
const fmt = (n: number) => formatDecimal(n, 1)
const dateLabel = formatDayMonth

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
const chartLabel = computed(() => t('reports.chart.label'))
</script>

<template>
  <section class="reports">
    <h1>{{ t('reports.title') }}</h1>
    <p v-if="loading" role="status">{{ t('reports.loading') }}</p>
    <p v-else-if="error" role="alert" data-testid="report-error">
      {{ msg(error) }} <button type="button" @click="load">{{ t('reports.retry') }}</button>
    </p>
    <p v-else-if="report && report.totalRepairs === 0" data-testid="report-empty" class="empty">
      {{ t('reports.empty') }}
    </p>
    <template v-else-if="report">
      <section aria-labelledby="turnaround-heading" class="card">
        <h2 id="turnaround-heading">{{ t('reports.weekly.title') }}</h2>
        <p class="sub">{{ t('reports.weekly.sub') }}</p>
        <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="chartLabel" class="chart" data-testid="turnaround-chart">
          <g v-for="tick in ticks" :key="tick">
            <line :x1="L" :x2="W - R" :y1="y(tick)" :y2="y(tick)" class="grid" />
            <text :x="L - 8" :y="y(tick) + 4" text-anchor="end" class="axis">{{ fmt(tick) }}</text>
          </g>
          <text :x="12" :y="T + plotH / 2" class="axis" text-anchor="middle" :transform="`rotate(-90 12 ${T + plotH / 2})`">{{ t('reports.axis.days') }}</text>
          <g v-for="(w, i) in report.weeks" :key="w.start" data-testid="week-bar" :data-week="w.start">
            <template v-if="w.averageDays !== null">
              <rect :x="x(i)" :y="y(w.averageDays)" :width="barW" :height="Math.max(0, T + plotH - y(w.averageDays))" rx="3" class="bar" />
              <text :x="x(i) + barW / 2" :y="y(w.averageDays) - 6" text-anchor="middle" class="value" data-testid="week-value">{{ fmt(w.averageDays) }}</text>
            </template>
            <text v-else :x="x(i) + barW / 2" :y="T + plotH - 8" text-anchor="middle" class="nodata" data-testid="week-nodata">{{ t('reports.noData') }}</text>
            <text :x="x(i) + barW / 2" :y="H - 18" text-anchor="middle" class="axis">{{ dateLabel(w.start) }}</text>
          </g>
        </svg>
        <table class="data">
          <caption class="sr-only">{{ t('reports.weekly.title') }}</caption>
          <thead><tr><th scope="col">{{ t('reports.col.week') }}</th><th scope="col">{{ t('reports.col.repairs') }}</th><th scope="col">{{ t('reports.col.average') }}</th></tr></thead>
          <tbody>
            <tr v-for="w in report.weeks" :key="w.start">
              <td>{{ dateLabel(w.start) }}</td><td>{{ formatNumber(w.repairs) }}</td>
              <td>{{ w.averageDays === null ? t('reports.noData') : fmt(w.averageDays) }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="steps-heading" class="card">
        <h2 id="steps-heading">{{ t('reports.steps.title') }}</h2>
        <p class="sub">{{ t('reports.steps.sub', { count: formatNumber(report.totalRepairs), repairs: t(report.totalRepairs === 1 ? 'reports.repair.one' : 'reports.repair.many') }) }}</p>
        <ul class="steps">
          <li v-for="s in report.steps" :key="s.status" data-testid="step-row" :class="{ longest: s.longest }">
            <span class="step-name">{{ label(s.status) }}</span>
            <span class="track"><span class="fill" :style="{ width: (s.averageDays / maxStep) * 100 + '%' }"></span></span>
            <span class="step-val">{{ t('reports.days', { value: fmt(s.averageDays) }) }}</span>
            <span class="tag"><span v-if="s.longest" class="longest-badge" data-testid="longest-step">{{ t('reports.longest') }}</span></span>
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
