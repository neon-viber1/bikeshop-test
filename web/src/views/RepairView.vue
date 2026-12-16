<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ApiError, getBike, getRepair, listMechanics, patchStatus,
  type BikeWithCustomer, type Mechanic, type RepairWithHistory,
} from '../api'
import { actionLabel, nextStatuses, statusLabel } from '../repairStatus'

const route = useRoute()
const repair = ref<RepairWithHistory | null>(null)
const bike = ref<BikeWithCustomer | null>(null)
const mechanics = ref<Mechanic[]>([])
const loading = ref(true)
const notFound = ref(false)
const loadError = ref('')
const actionError = ref('')
const busy = ref(false)
let seq = 0

const id = computed(() => String(route.params.id))
const mechanicName = computed(
  () => mechanics.value.find((m) => m.id === repair.value?.mechanicId)?.name ?? 'Unassigned',
)
const actions = computed(() => (repair.value ? nextStatuses(repair.value.status) : []))
const fmt = (iso: string) => new Date(iso).toLocaleString()

async function load() {
  const my = ++seq
  loading.value = true
  notFound.value = false
  loadError.value = ''
  actionError.value = ''
  repair.value = null
  bike.value = null
  try {
    const r = await getRepair(id.value)
    const [b, m] = await Promise.all([getBike(r.bikeId), listMechanics()])
    if (my !== seq) return
    repair.value = r
    bike.value = b
    mechanics.value = m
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

async function change(status: string) {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    await patchStatus(id.value, status)
    await refresh()
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'Could not change the status'
    try { await refresh() } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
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
    <p data-testid="status">Status: <strong class="badge">{{ statusLabel(repair.status) }}</strong></p>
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
      <dt>Mechanic</dt><dd>{{ mechanicName }}</dd>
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
    <div v-else class="actions">
      <button v-for="s in actions" :key="s" type="button" :disabled="busy" @click="change(s)">
        {{ actionLabel(s) }}
      </button>
    </div>
  </article>
</template>

<style scoped>
.badge { padding: 0.1rem 0.5rem; border: 1px solid #1b2a41; border-radius: 1rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; }
dt { font-weight: 600; }
dd { margin: 0; }
.actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.error { color: #a00; }
</style>
