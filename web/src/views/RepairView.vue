<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ApiError, CONFLICT_MESSAGE, addRepairPart, createQuote, setUrgent, getBike, getRepair, listMechanics, listParts, patchStatus, removeRepairPart,
  setLabour, setRepairPartQty,
  type BikeWithCustomer, type Mechanic, type Part, type RepairWithHistory,
} from '../api'
import { actionLabel, nextStatuses, statusLabel } from '../repairStatus'
import { describeRepairChanges } from '../repairChanges'

const route = useRoute()
const repair = ref<RepairWithHistory | null>(null)
const bike = ref<BikeWithCustomer | null>(null)
const mechanics = ref<Mechanic[]>([])
const parts = ref<Part[]>([])
const partId = ref('')
const newQty = ref(1)
const partsError = ref('')
const partsListError = ref('')
const loading = ref(true)
const notFound = ref(false)
const loadError = ref('')
const actionError = ref('')
const busy = ref(false)
const quoteError = ref('')
// Set when the API refused a change because the repair moved on; the typed values below are kept.
const conflict = ref<string[] | null>(null)
// Values typed into the quantity and labour fields that are not saved yet (kept after a refusal).
const qtyDrafts = ref<Record<string, number>>({})
const labourDraft = ref<number | null>(null)
let seq = 0

const id = computed(() => String(route.params.id))
const mechanicName = computed(
  () => mechanics.value.find((m) => m.id === repair.value?.mechanicId)?.name ?? 'Unassigned',
)
const actions = computed(() => (repair.value ? nextStatuses(repair.value.status) : []))
const locked = computed(() => repair.value?.status === 'collected' || repair.value?.status === 'cancelled')
const labourOptions = Array.from({ length: 33 }, (_, i) => i * 15)
const euro = (cents: number) => '€' + (cents / 100).toFixed(2)
const fmt = (iso: string) => new Date(iso).toLocaleString()

// The part list only feeds the add-part form, so a failure must not take the whole page down.
async function fetchParts() {
  try {
    const p = await listParts()
    partsListError.value = ''
    return p
  } catch (e) {
    partsListError.value = e instanceof Error ? e.message : 'Could not load the parts list'
    return null
  }
}

async function load() {
  const my = ++seq
  loading.value = true
  notFound.value = false
  loadError.value = ''
  actionError.value = ''
  partsError.value = ''
  partsListError.value = ''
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
    else loadError.value = e instanceof Error ? e.message : 'Could not load the repair'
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
  const lines = before ? describeRepairChanges(before, cur) : []
  if (wanted && !nextStatuses(cur.status).includes(wanted)) {
    lines.push(`"${actionLabel(wanted)}" is no longer possible for this repair.`)
  }
  repair.value = cur
  conflict.value = lines
  const p = await fetchParts()
  if (p) parts.value = p
}

async function change(status: string) {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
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
    actionError.value = e instanceof Error ? e.message : 'Could not change the status'
    try { await refresh() } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
}

// Runs one parts or labour change, then reloads the repair and the part list so stock and total are current.
async function edit(fn: () => Promise<unknown>, failure: string, settled?: () => void) {
  if (busy.value) return
  busy.value = true
  partsError.value = ''
  try {
    await fn()
    conflict.value = null
  } catch (e) {
    if (e instanceof ApiError && e.status === 412) {
      try { await handleConflict(e) } catch { /* keep current view */ }
      busy.value = false
      return
    }
    partsError.value = e instanceof Error ? e.message : failure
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
  actionError.value = ''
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
    actionError.value = e instanceof Error ? e.message : 'Could not change urgent'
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
  quoteError.value = ''
  try {
    await createQuote(id.value)
    conflict.value = null
  } catch (e) {
    quoteError.value = e instanceof Error ? e.message : 'Could not create the quote'
  }
  try { await refresh() } catch { /* keep current view */ }
  busy.value = false
}

const addPart = () => {
  if (!partId.value) return
  return edit(() => addRepairPart(id.value, partId.value, newQty.value), 'Could not add the part')
}
const saveQty = (lineId: string, qty: number) =>
  edit(() => setRepairPartQty(id.value, lineId, qty), 'Could not change the quantity', () => { delete qtyDrafts.value[lineId] })
const changeQty = (lineId: string, ev: Event) => {
  qtyDrafts.value[lineId] = Number((ev.target as HTMLInputElement).value)
  return saveQty(lineId, qtyDrafts.value[lineId])
}
const qtyOf = (l: { id: string; quantity: number }) => qtyDrafts.value[l.id] ?? l.quantity
const removePart = (lineId: string) => edit(() => removeRepairPart(id.value, lineId), 'Could not remove the part')
const saveLabour = (minutes: number) =>
  edit(() => setLabour(id.value, minutes), 'Could not change the labour', () => { labourDraft.value = null })
const changeLabour = (ev: Event) => {
  labourDraft.value = Number((ev.target as HTMLSelectElement).value)
  return saveLabour(labourDraft.value)
}

watch(id, load, { immediate: true })
</script>

<template>
  <p v-if="loading" role="status">Loading repair…</p>
  <section v-else-if="notFound">
    <h1>Repair not found</h1>
    <RouterLink to="/workshop">Back to the workshop</RouterLink>
  </section>
  <section v-else-if="loadError" role="alert">
    <p>{{ loadError }}</p>
    <button type="button" @click="load">Retry</button>
  </section>
  <article v-else-if="repair && bike">
    <h1>Repair {{ repair.number }}</h1>
    <div v-if="conflict" role="alert" class="conflict" data-testid="conflict-notice">
      <p><strong>{{ CONFLICT_MESSAGE }}</strong></p>
      <ul v-if="conflict.length" data-testid="conflict-changes">
        <li v-for="c in conflict" :key="c">{{ c }}</li>
      </ul>
      <p>The page now shows the current repair. What you typed is still in the form; check it and save again.</p>
      <button type="button" data-testid="conflict-dismiss" @click="conflict = null">Dismiss</button>
    </div>
    <p data-testid="status">Status: <strong class="badge">{{ statusLabel(repair.status) }}</strong></p>
    <p data-testid="urgent">Urgent:
      <strong v-if="repair.urgent" class="urgent-badge" data-testid="urgent-badge">⚠ Urgent</strong><strong v-else>No</strong>
      <button type="button" data-testid="urgent-toggle" :disabled="busy" @click="toggleUrgent">
        {{ repair.urgent ? 'Make not urgent' : 'Mark as urgent' }}
      </button>
    </p>
    <h2>Problem</h2>
    <p data-testid="description">{{ repair.description }}</p>

    <h2>Bike</h2>
    <dl>
      <dt>Bike</dt><dd>{{ bike.brand }} {{ bike.model }}</dd>
      <dt>Frame number</dt><dd>{{ bike.frameNumber }}</dd>
      <dt>Type</dt><dd>{{ bike.type }}</dd>
    </dl>

    <h2>Owner</h2>
    <dl>
      <dt>Name</dt><dd>{{ bike.customer.name }}</dd>
      <dt>Phone</dt><dd>{{ bike.customer.phone }}</dd>
      <dt>Email</dt><dd>{{ bike.customer.email || '–' }}</dd>
    </dl>

    <h2>Workshop</h2>
    <dl>
      <dt>Mechanic</dt><dd data-testid="mechanic">{{ mechanicName }}</dd>
      <dt>Planned</dt><dd data-testid="planned">{{ repair.plan ? `${repair.plan.date}, ${repair.plan.hours} h` : 'Not planned' }}</dd>
      <dt>Created</dt><dd>{{ fmt(repair.createdAt) }}</dd>
      <dt>Updated</dt><dd data-testid="updated">{{ fmt(repair.updatedAt) }}</dd>
    </dl>

    <h2>History</h2>
    <p v-if="!repair.history.length">No changes yet</p>
    <ol v-else aria-label="History">
      <li v-for="(h, i) in repair.history" :key="i">
        {{ statusLabel(h.from) }} → {{ statusLabel(h.to) }} <time :datetime="h.at">{{ fmt(h.at) }}</time>
      </li>
    </ol>

    <h2>Next actions</h2>
    <p v-if="actionError" role="alert" class="error">{{ actionError }}</p>
    <p v-if="!actions.length">No further actions</p>
    <div v-else class="actions" data-testid="actions">
      <button v-for="s in actions" :key="s" type="button" :disabled="busy" @click="change(s)">
        {{ actionLabel(s) }}
      </button>
    </div>

    <h2>Parts and labour</h2>
    <p v-if="locked" data-testid="locked-note">This repair is {{ statusLabel(repair.status).toLowerCase() }}; parts and labour can no longer be changed.</p>
    <p v-if="partsError" role="alert" class="error" data-testid="parts-error">{{ partsError }}</p>
    <p v-if="!repair.parts.length">No parts yet</p>
    <table v-else data-testid="parts-table" aria-label="Parts">
      <thead>
        <tr><th>Part</th><th>SKU</th><th>Unit price</th><th>Quantity</th><th>Total</th><th v-if="!locked"><span class="sr-only">Actions</span></th></tr>
      </thead>
      <tbody>
        <tr v-for="l in repair.parts" :key="l.id" data-testid="part-row">
          <td>{{ l.name }}</td>
          <td>{{ l.sku }}</td>
          <td>{{ euro(l.unitPriceCents) }}</td>
          <td v-if="locked">{{ l.quantity }}</td>
          <td v-else>
            <input type="number" min="1" step="1" :value="qtyOf(l)" :disabled="busy" data-testid="part-qty-input"
              :aria-label="`Quantity of ${l.name}`" @change="changeQty(l.id, $event)" />
            <button v-if="l.id in qtyDrafts" type="button" :disabled="busy" data-testid="save-qty"
              :aria-label="`Save quantity of ${l.name}`" @click="saveQty(l.id, qtyDrafts[l.id])">Save</button>
          </td>
          <td data-testid="line-total">{{ euro(l.lineTotalCents) }}</td>
          <td v-if="!locked">
            <button type="button" :disabled="busy" :aria-label="`Remove ${l.name}`" @click="removePart(l.id)">Remove</button>
          </td>
        </tr>
      </tbody>
    </table>

    <p v-if="partsListError && !locked" role="alert" class="error" data-testid="parts-list-error">Could not load the parts list: {{ partsListError }}</p>
    <form v-if="!locked" class="add-part" @submit.prevent="addPart">
      <label>Part
        <select v-model="partId" data-testid="part-select" :disabled="busy">
          <option v-for="p in parts" :key="p.id" :value="p.id">{{ p.name }} ({{ p.sku }}, {{ p.stock }} in stock)</option>
        </select>
      </label>
      <label>Quantity
        <input v-model.number="newQty" type="number" min="1" step="1" :disabled="busy" data-testid="new-part-qty" />
      </label>
      <button type="submit" :disabled="busy || !partId" data-testid="add-part">Add part</button>
    </form>

    <p>
      <label v-if="!locked">Labour
        <select :value="labourDraft ?? repair.labour.minutes" :disabled="busy" data-testid="labour-minutes" @change="changeLabour">
          <option v-for="m in labourOptions" :key="m" :value="m">{{ m }} min</option>
        </select>
        <button v-if="labourDraft !== null" type="button" :disabled="busy" data-testid="save-labour"
          @click="saveLabour(labourDraft)">Save labour</button>
        at {{ euro(repair.labour.rateCents) }} per hour
      </label>
      <span v-else data-testid="labour-readonly">Labour: {{ repair.labour.minutes }} min at {{ euro(repair.labour.rateCents) }} per hour</span>
      = <span data-testid="labour-total">{{ euro(repair.labour.totalCents) }}</span>
    </p>
    <p><strong>Total: <span data-testid="running-total">{{ euro(repair.totals.totalCents) }}</span></strong>
      (parts {{ euro(repair.totals.partsCents) }} + labour {{ euro(repair.totals.labourCents) }})</p>

    <h2>Quote</h2>
    <p v-if="quoteError" role="alert" class="error" data-testid="quote-error">{{ quoteError }}</p>
    <p v-if="!quote">No quote yet. Repairs above €100.00 incl. VAT need an approved quote before they can go to In repair.</p>
    <div v-else data-testid="quote-section">
      <p data-testid="quote-status">Status: <strong>{{ quoteState }}</strong>
        <span v-if="quoteState === 'outdated'"> (the repair changed after the quote was made; make a new quote)</span></p>
      <dl>
        <dt>Subtotal</dt><dd data-testid="quote-subtotal">{{ euro(quote.subtotalCents) }}</dd>
        <dt>VAT 21%</dt><dd data-testid="quote-vat">{{ euro(quote.vatCents) }}</dd>
        <dt>Total incl. VAT</dt><dd data-testid="quote-total">{{ euro(quote.totalCents) }}</dd>
        <template v-if="quote.remark"><dt>Customer remark</dt><dd data-testid="quote-remark-shown">{{ quote.remark }}</dd></template>
      </dl>
      <p>Link for the customer: <a :href="quote.path" data-testid="quote-link">{{ quoteLink }}</a></p>
    </div>
    <button v-if="!locked" type="button" :disabled="busy" data-testid="create-quote" @click="makeQuote">
      {{ quote ? 'Make a new quote' : 'Create quote' }}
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
