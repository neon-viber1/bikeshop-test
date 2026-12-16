<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ApiError, addRepairPart, createQuote, setUrgent, getBike, getRepair, listMechanics, listParts, patchStatus, removeRepairPart,
  setLabour, setRepairPartQty,
  type BikeWithCustomer, type Mechanic, type Part, type RepairWithHistory,
} from '../api'
import { actionLabel, nextStatuses, statusLabel } from '../repairStatus'
import { describeRepairChanges, describeUnavailable } from '../repairChanges'
import { bikeTypeLabel, failure, formatDateTime, formatMoney, formatNumber, msg, t, type MessageKey, type Msg } from '../i18n'

const route = useRoute()
const repair = ref<RepairWithHistory | null>(null)
const bike = ref<BikeWithCustomer | null>(null)
const mechanics = ref<Mechanic[]>([])
const parts = ref<Part[]>([])
const partId = ref('')
const newQty = ref(1)
const partsError = ref<Msg | null>(null)
const partsListError = ref<Msg | null>(null)
const loading = ref(true)
const notFound = ref(false)
const loadError = ref<Msg | null>(null)
const actionError = ref<Msg | null>(null)
const busy = ref(false)
const quoteError = ref<Msg | null>(null)
// Set when the API refused a change because the repair moved on; the typed values below are kept.
const conflict = ref<{ before: RepairWithHistory | null; wanted?: string } | null>(null)
// The lines that say what changed, worded in the active language.
const conflictLines = computed(() => {
  const c = conflict.value
  const cur = repair.value
  if (!c || !cur) return []
  const lines = c.before ? describeRepairChanges(c.before, cur) : []
  return c.wanted ? [...lines, ...describeUnavailable(cur, c.wanted)] : lines
})
// Values typed into the quantity and labour fields that are not saved yet (kept after a refusal).
const qtyDrafts = ref<Record<string, number>>({})
const labourDraft = ref<number | null>(null)
let seq = 0

const id = computed(() => String(route.params.id))
const mechanicName = computed(
  () => mechanics.value.find((m) => m.id === repair.value?.mechanicId)?.name ?? t('common.unassigned'),
)
const actions = computed(() => (repair.value ? nextStatuses(repair.value.status) : []))
const locked = computed(() => repair.value?.status === 'collected' || repair.value?.status === 'cancelled')
const labourOptions = Array.from({ length: 33 }, (_, i) => i * 15)
const euro = formatMoney
const fmt = formatDateTime

// The part list only feeds the add-part form, so a failure must not take the whole page down.
async function fetchParts() {
  try {
    const p = await listParts()
    partsListError.value = null
    return p
  } catch (e) {
    partsListError.value = failure(e, 'repair.error.partsList')
    return null
  }
}

async function load() {
  const my = ++seq
  loading.value = true
  notFound.value = false
  loadError.value = null
  actionError.value = null
  partsError.value = null
  partsListError.value = null
  repair.value = null
  bike.value = null
  conflict.value = null
  qtyDrafts.value = {}
  labourDraft.value = null
  try {
    const r = await getRepair(id.value)
    const [b, m, p] = await Promise.all([getBike(r.bikeId), listMechanics(), fetchParts()])
    if (my !== seq) return
    repair.value = r
    bike.value = b
    mechanics.value = m
    parts.value = p ?? []
    partId.value = parts.value[0]?.id ?? ''
  } catch (e) {
    if (my !== seq) return
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else loadError.value = failure(e, 'repair.error.load')
  } finally {
    if (my === seq) loading.value = false
  }
}

async function refresh() {
  const my = seq
  const r = await getRepair(id.value)
  if (my === seq) repair.value = r
}

// A refused change (412): show the current repair and tell what changed. Typed values stay as they are.
async function handleConflict(e: ApiError, wanted?: string) {
  const before = repair.value
  let cur = e.current
  if (!cur || !Array.isArray(cur.parts)) cur = await getRepair(id.value)
  repair.value = cur
  conflict.value = { before, wanted }
  const p = await fetchParts()
  if (p) parts.value = p
}

async function change(status: string) {
  if (busy.value) return
  busy.value = true
  actionError.value = null
  try {
    await patchStatus(id.value, status)
    conflict.value = null
    await refresh()
  } catch (e) {
    if (e instanceof ApiError && e.status === 412) {
      try { await handleConflict(e, status) } catch { /* keep current view */ }
      busy.value = false
      return
    }
    actionError.value = failure(e, 'repair.error.status')
    try { await refresh() } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
}

// Runs one parts or labour change, then reloads the repair and the part list so stock and total are current.
async function edit(fn: () => Promise<unknown>, failureKey: MessageKey, settled?: () => void) {
  if (busy.value) return
  busy.value = true
  partsError.value = null
  try {
    await fn()
    conflict.value = null
  } catch (e) {
    if (e instanceof ApiError && e.status === 412) {
      try { await handleConflict(e) } catch { /* keep current view */ }
      busy.value = false
      return
    }
    partsError.value = failure(e, failureKey)
  }
  settled?.() // saved or refused for another reason (not a 412): the field shows the server value again
  try {
    const my = seq
    const [r, p] = await Promise.all([getRepair(id.value), fetchParts()])
    if (my === seq) { repair.value = r; if (p) parts.value = p }
  } catch { /* keep current view */ }
  busy.value = false
}

async function toggleUrgent() {
  if (busy.value || !repair.value) return
  busy.value = true
  actionError.value = null
  try {
    await setUrgent(id.value, !repair.value.urgent)
    conflict.value = null
    await refresh()
  } catch (e) {
    if (e instanceof ApiError && e.status === 412) {
      try { await handleConflict(e) } catch { /* keep current view */ }
      busy.value = false
      return
    }
    actionError.value = failure(e, 'urgent.changeError')
    try { await refresh() } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
}

const quote = computed(() => repair.value?.quote ?? null)
const quoteState = computed(() => {
  const q = quote.value
  if (!q) return ''
  if (q.status === 'declined') return 'declined'
  if (!q.current) return 'outdated'
  return q.status
})
const quoteLink = computed(() => (quote.value ? `${window.location.origin}${quote.value.path}` : ''))
async function makeQuote() {
  if (busy.value) return
  busy.value = true
  quoteError.value = null
  try {
    await createQuote(id.value)
    conflict.value = null
  } catch (e) {
    quoteError.value = failure(e, 'repair.error.quote')
  }
  try { await refresh() } catch { /* keep current view */ }
  busy.value = false
}

const addPart = () => {
  if (!partId.value) return
  return edit(() => addRepairPart(id.value, partId.value, newQty.value), 'repair.error.add')
}
const saveQty = (lineId: string, qty: number) =>
  edit(() => setRepairPartQty(id.value, lineId, qty), 'repair.error.qty', () => { delete qtyDrafts.value[lineId] })
const changeQty = (lineId: string, ev: Event) => {
  qtyDrafts.value[lineId] = Number((ev.target as HTMLInputElement).value)
  return saveQty(lineId, qtyDrafts.value[lineId])
}
const qtyOf = (l: { id: string; quantity: number }) => qtyDrafts.value[l.id] ?? l.quantity
const removePart = (lineId: string) => edit(() => removeRepairPart(id.value, lineId), 'repair.error.remove')
const saveLabour = (minutes: number) =>
  edit(() => setLabour(id.value, minutes), 'repair.error.labour', () => { labourDraft.value = null })
const changeLabour = (ev: Event) => {
  labourDraft.value = Number((ev.target as HTMLSelectElement).value)
  return saveLabour(labourDraft.value)
}

watch(id, load, { immediate: true })
</script>

<template>
  <p v-if="loading" role="status">{{ t('repair.loading') }}</p>
  <section v-else-if="notFound">
    <h1>{{ t('repair.notFound') }}</h1>
    <RouterLink to="/workshop">{{ t('repair.backToWorkshop') }}</RouterLink>
  </section>
  <section v-else-if="loadError" role="alert">
    <p>{{ msg(loadError) }}</p>
    <button type="button" @click="load">{{ t('common.retry') }}</button>
  </section>
  <article v-else-if="repair && bike">
    <h1>{{ t('repair.heading', { number: repair.number }) }}</h1>
    <div v-if="conflict" role="alert" class="conflict" data-testid="conflict-notice">
      <p><strong>{{ t('repair.conflict') }}</strong></p>
      <ul v-if="conflictLines.length" data-testid="conflict-changes">
        <li v-for="c in conflictLines" :key="c">{{ c }}</li>
      </ul>
      <p>{{ t('repair.conflictHint') }}</p>
      <button type="button" data-testid="conflict-dismiss" @click="conflict = null">{{ t('common.dismiss') }}</button>
    </div>
    <p data-testid="status">{{ t('repair.status') }} <strong class="badge">{{ statusLabel(repair.status) }}</strong></p>
    <p data-testid="urgent">{{ t('repair.urgent') }}
      <strong v-if="repair.urgent" class="urgent-badge" data-testid="urgent-badge">⚠ {{ t('urgent.badge') }}</strong><strong v-else>{{ t('common.no') }}</strong>
      <button type="button" data-testid="urgent-toggle" :disabled="busy" @click="toggleUrgent">
        {{ repair.urgent ? t('urgent.makeNot') : t('urgent.make') }}
      </button>
    </p>
    <h2>{{ t('repair.problem') }}</h2>
    <p data-testid="description">{{ repair.description }}</p>

    <h2>{{ t('repair.bike') }}</h2>
    <dl>
      <dt>{{ t('repair.bike') }}</dt><dd>{{ bike.brand }} {{ bike.model }}</dd>
      <dt>{{ t('repair.frameNumber') }}</dt><dd>{{ bike.frameNumber }}</dd>
      <dt>{{ t('repair.type') }}</dt><dd>{{ bikeTypeLabel(bike.type) }}</dd>
    </dl>

    <h2>{{ t('repair.owner') }}</h2>
    <dl>
      <dt>{{ t('repair.name') }}</dt><dd>{{ bike.customer.name }}</dd>
      <dt>{{ t('repair.phone') }}</dt><dd>{{ bike.customer.phone }}</dd>
      <dt>{{ t('repair.email') }}</dt><dd>{{ bike.customer.email || t('common.none') }}</dd>
    </dl>

    <h2>{{ t('repair.workshop') }}</h2>
    <dl>
      <dt>{{ t('repair.mechanic') }}</dt><dd data-testid="mechanic">{{ mechanicName }}</dd>
      <dt>{{ t('repair.planned') }}</dt><dd data-testid="planned">{{ repair.plan ? `${repair.plan.date}, ${repair.plan.hours} h` : t('repair.notPlanned') }}</dd>
      <dt>{{ t('repair.created') }}</dt><dd>{{ fmt(repair.createdAt) }}</dd>
      <dt>{{ t('repair.updated') }}</dt><dd data-testid="updated">{{ fmt(repair.updatedAt) }}</dd>
    </dl>

    <h2>{{ t('repair.history') }}</h2>
    <p v-if="!repair.history.length">{{ t('repair.noHistory') }}</p>
    <ol v-else :aria-label="t('repair.history')">
      <li v-for="(h, i) in repair.history" :key="i">
        {{ statusLabel(h.from) }} → {{ statusLabel(h.to) }} <time :datetime="h.at">{{ fmt(h.at) }}</time>
      </li>
    </ol>

    <h2>{{ t('repair.nextActions') }}</h2>
    <p v-if="actionError" role="alert" class="error">{{ msg(actionError) }}</p>
    <p v-if="!actions.length">{{ t('repair.noActions') }}</p>
    <div v-else class="actions" data-testid="actions">
      <button v-for="s in actions" :key="s" type="button" :disabled="busy" @click="change(s)">
        {{ actionLabel(s) }}
      </button>
    </div>

    <h2>{{ t('repair.partsAndLabour') }}</h2>
    <p v-if="locked" data-testid="locked-note">{{ t('repair.locked', { status: statusLabel(repair.status).toLowerCase() }) }}</p>
    <p v-if="partsError" role="alert" class="error" data-testid="parts-error">{{ msg(partsError) }}</p>
    <p v-if="!repair.parts.length">{{ t('repair.noParts') }}</p>
    <table v-else data-testid="parts-table" :aria-label="t('repair.parts')">
      <thead>
        <tr><th>{{ t('repair.col.part') }}</th><th>{{ t('parts.col.sku') }}</th><th>{{ t('repair.col.unitPrice') }}</th><th>{{ t('repair.col.quantity') }}</th><th>{{ t('repair.col.total') }}</th><th v-if="!locked"><span class="sr-only">{{ t('parts.col.actions') }}</span></th></tr>
      </thead>
      <tbody>
        <tr v-for="l in repair.parts" :key="l.id" data-testid="part-row">
          <td>{{ l.name }}</td>
          <td>{{ l.sku }}</td>
          <td>{{ euro(l.unitPriceCents) }}</td>
          <td v-if="locked">{{ formatNumber(l.quantity) }}</td>
          <td v-else>
            <input type="number" min="1" step="1" :value="qtyOf(l)" :disabled="busy" data-testid="part-qty-input"
              :aria-label="t('repair.qtyOf', { name: l.name })" @change="changeQty(l.id, $event)" />
            <button v-if="l.id in qtyDrafts" type="button" :disabled="busy" data-testid="save-qty"
              :aria-label="t('repair.saveQtyOf', { name: l.name })" @click="saveQty(l.id, qtyDrafts[l.id])">{{ t('common.save') }}</button>
          </td>
          <td data-testid="line-total">{{ euro(l.lineTotalCents) }}</td>
          <td v-if="!locked">
            <button type="button" :disabled="busy" :aria-label="t('repair.removeNamed', { name: l.name })" @click="removePart(l.id)">{{ t('repair.remove') }}</button>
          </td>
        </tr>
      </tbody>
    </table>

    <p v-if="partsListError && !locked" role="alert" class="error" data-testid="parts-list-error">{{ t('repair.partsListError', { reason: msg(partsListError) }) }}</p>
    <form v-if="!locked" class="add-part" @submit.prevent="addPart">
      <label>{{ t('repair.part') }}
        <select v-model="partId" data-testid="part-select" :disabled="busy">
          <option v-for="p in parts" :key="p.id" :value="p.id">{{ t('repair.partOption', { name: p.name, sku: p.sku, stock: formatNumber(p.stock) }) }}</option>
        </select>
      </label>
      <label>{{ t('repair.col.quantity') }}
        <input v-model.number="newQty" type="number" min="1" step="1" :disabled="busy" data-testid="new-part-qty" />
      </label>
      <button type="submit" :disabled="busy || !partId" data-testid="add-part">{{ t('repair.addPart') }}</button>
    </form>

    <p>
      <label v-if="!locked">{{ t('repair.labour') }}
        <select :value="labourDraft ?? repair.labour.minutes" :disabled="busy" data-testid="labour-minutes" @change="changeLabour">
          <option v-for="m in labourOptions" :key="m" :value="m">{{ t('repair.minutes', { minutes: formatNumber(m) }) }}</option>
        </select>
        <button v-if="labourDraft !== null" type="button" :disabled="busy" data-testid="save-labour"
          @click="saveLabour(labourDraft)">{{ t('repair.saveLabour') }}</button>
        {{ t('repair.rate', { rate: euro(repair.labour.rateCents) }) }}
      </label>
      <span v-else data-testid="labour-readonly">{{ t('repair.labourReadonly', { minutes: formatNumber(repair.labour.minutes), rate: euro(repair.labour.rateCents) }) }}</span>
      = <span data-testid="labour-total">{{ euro(repair.labour.totalCents) }}</span>
    </p>
    <p><strong>{{ t('repair.total') }} <span data-testid="running-total">{{ euro(repair.totals.totalCents) }}</span></strong>
      {{ t('repair.totalBreakdown', { parts: euro(repair.totals.partsCents), labour: euro(repair.totals.labourCents) }) }}</p>

    <h2>{{ t('repair.quote') }}</h2>
    <p v-if="quoteError" role="alert" class="error" data-testid="quote-error">{{ msg(quoteError) }}</p>
    <p v-if="!quote">{{ t('repair.noQuote', { limit: euro(10000), status: statusLabel('in_repair') }) }}</p>
    <div v-else data-testid="quote-section">
      <p data-testid="quote-status">{{ t('repair.status') }} <strong>{{ t(`quoteState.${quoteState}` as MessageKey) }}</strong>
        <span v-if="quoteState === 'outdated'"> {{ t('repair.quoteOutdated') }}</span></p>
      <dl>
        <dt>{{ t('quote.subtotal') }}</dt><dd data-testid="quote-subtotal">{{ euro(quote.subtotalCents) }}</dd>
        <dt>{{ t('quote.vat') }}</dt><dd data-testid="quote-vat">{{ euro(quote.vatCents) }}</dd>
        <dt>{{ t('quote.totalInclVat') }}</dt><dd data-testid="quote-total">{{ euro(quote.totalCents) }}</dd>
        <template v-if="quote.remark"><dt>{{ t('repair.customerRemark') }}</dt><dd data-testid="quote-remark-shown">{{ quote.remark }}</dd></template>
      </dl>
      <p>{{ t('repair.quoteLink') }} <a :href="quote.path" data-testid="quote-link">{{ quoteLink }}</a></p>
    </div>
    <button v-if="!locked" type="button" :disabled="busy" data-testid="create-quote" @click="makeQuote">
      {{ quote ? t('repair.newQuote') : t('repair.createQuote') }}
    </button>
  </article>
</template>

<style scoped>
.urgent-badge { color: #7a1410; background: #fdecea; border: 1px solid #b3261e; border-radius: 4px; padding: 0 0.4rem; }
.badge { padding: 0.1rem 0.5rem; border: 1px solid #1b2a41; border-radius: 1rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
dt { font-weight: 600; }
dd { margin: 0; }
.actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.error { color: #a00; }
.conflict { border: 1px solid #b26a00; background: #fff4e0; padding: 0.5rem 1rem; margin-bottom: 1rem; }
table { border-collapse: collapse; margin-bottom: 1rem; }
th, td { border: 1px solid #ccc; padding: 0.25rem 0.5rem; text-align: left; }
.add-part { display: flex; gap: 0.75rem; align-items: end; flex-wrap: wrap; margin-bottom: 1rem; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
</style>
