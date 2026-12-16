<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { statusLabel } from '../repairStatus'
import { formatNumber, msg, t, type Msg } from '../i18n'

interface Repair { id: string; number: string; bikeId: string; description: string; status: string; mechanicId: string; createdAt: string }
interface Mechanic { id: string; name: string }

const STORAGE_KEY = 'myDayMechanic'
const OPEN = ['received', 'diagnosed', 'waiting_for_parts', 'in_repair', 'ready']
// what needs action first
const ORDER = ['in_repair', 'diagnosed', 'received', 'waiting_for_parts', 'ready']
// The one forward move offered here; sideways moves and cancelling stay on the repair order page.
const FORWARD: Record<string, string> = {
  received: 'diagnosed', diagnosed: 'in_repair', waiting_for_parts: 'in_repair', in_repair: 'ready', ready: 'collected',
}

const route = useRoute()
const router = useRouter()
const mechanics = ref<Mechanic[]>([])
const mechanicId = ref('')
const repairs = ref<Repair[]>([])
const bikes = ref<Record<string, string>>({})
const loading = ref(true)
const loadError = ref(false)
const notice = ref(false)
const announcement = ref<Msg | null>(null)
const pending = ref(new Set<string>())
const cardErrors = ref<Record<string, Msg>>({})
let token = 0

const sorted = computed(() =>
  [...repairs.value].sort((a, b) =>
    ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.createdAt.localeCompare(b.createdAt)),
)
const bikeName = (r: Repair) => bikes.value[r.bikeId] ?? t('myDay.unknownBike')
const nextOf = (r: Repair) => FORWARD[r.status]
const buttonLabel = (r: Repair) => t('repair.action.markAs', { status: statusLabel(nextOf(r)) })

async function getJSON<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Request failed (${res.status})`)
  return res.json() as Promise<T>
}

async function loadRepairs() {
  const my = ++token
  loading.value = true
  loadError.value = false
  notice.value = false
  cardErrors.value = {}
  try {
    const qs = new URLSearchParams({ mechanicId: mechanicId.value })
    for (const s of OPEN) qs.append('status', s)
    const list = await getJSON<Repair[]>('/api/repairs?' + qs.toString())
    const names: Record<string, string> = {}
    await Promise.all([...new Set(list.map((r) => r.bikeId))].map(async (id) => {
      try {
        const b = await getJSON<{ brand: string; model: string }>(`/api/bikes/${encodeURIComponent(id)}`)
        names[id] = `${b.brand} ${b.model}`
      } catch { /* shown as Unknown bike */ }
    }))
    if (my !== token) return // a later mechanic choice owns the list
    bikes.value = names
    repairs.value = list.filter((r) => r.mechanicId === mechanicId.value && OPEN.includes(r.status))
  } catch {
    if (my !== token) return
    loadError.value = true
  } finally {
    if (my === token) loading.value = false
  }
}

async function init() {
  loading.value = true
  loadError.value = false
  try {
    mechanics.value = await getJSON<Mechanic[]>('/api/mechanics')
  } catch {
    loadError.value = true
    loading.value = false
    return
  }
  const wanted = String(route.query.mechanic ?? '') || localStorage.getItem(STORAGE_KEY) || ''
  mechanicId.value = mechanics.value.find((m) => m.id === wanted)?.id ?? mechanics.value[0]?.id ?? ''
  if (!mechanicId.value) { loading.value = false; return }
  await loadRepairs()
}
onMounted(init)

function retry() {
  if (!mechanics.value.length) return init()
  return loadRepairs()
}

function choose() {
  localStorage.setItem(STORAGE_KEY, mechanicId.value)
  router.replace({ query: { ...route.query, mechanic: mechanicId.value } })
  loadRepairs()
}
watch(() => route.query.mechanic, (q) => {
  if (typeof q === 'string' && q !== mechanicId.value && mechanics.value.some((m) => m.id === q)) {
    mechanicId.value = q
    loadRepairs()
  }
})

function apply(fresh: Repair) {
  const i = repairs.value.findIndex((r) => r.id === fresh.id)
  if (i < 0) return
  if (!OPEN.includes(fresh.status) || fresh.mechanicId !== mechanicId.value) repairs.value.splice(i, 1)
  else repairs.value[i] = { ...repairs.value[i], ...fresh }
}

async function advance(r: Repair) {
  const to = nextOf(r)
  if (!to || pending.value.has(r.id)) return
  pending.value.add(r.id)
  notice.value = false
  delete cardErrors.value[r.id]
  const url = `/api/repairs/${encodeURIComponent(r.id)}`
  try {
    const read = await fetch(url)
    if (!read.ok) throw new Error(`Request failed (${read.status})`)
    const fresh: Repair = await read.json()
    const etag = read.headers.get('ETag') ?? ''
    if (fresh.status !== r.status) {
      apply(fresh)
      notice.value = true
      return
    }
    const res = await fetch(`${url}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'If-Match': etag },
      body: JSON.stringify({ status: to }),
    })
    let body: any = null
    try { body = await res.json() } catch { /* no body */ }
    if (res.status === 412) {
      notice.value = true
      if (body?.status) apply(body)
    } else if (res.status === 409) {
      cardErrors.value[r.id] = typeof body?.error === 'string' ? { text: body.error } : { key: 'myDay.refused' }
    } else if (!res.ok) {
      cardErrors.value[r.id] = { key: 'myDay.failed', params: { status: res.status } }
    } else {
      apply(body)
      announcement.value = { key: 'myDay.announce', params: { number: r.number, status: statusLabel(body.status) } }
    }
  } catch {
    cardErrors.value[r.id] = { key: 'myDay.unreachable' }
  } finally {
    pending.value.delete(r.id)
  }
}
</script>

<template>
  <div class="my-day">
    <h1>{{ t('myDay.title') }}</h1>
    <label class="mechanic">
      <span>{{ t('myDay.mechanic') }}</span>
      <select v-model="mechanicId" @change="choose">
        <option v-for="m in mechanics" :key="m.id" :value="m.id">{{ m.name }}</option>
      </select>
    </label>
    <p v-if="loading" role="status">{{ t('myDay.loading') }}</p>
    <div v-else-if="loadError" role="alert" class="notice">
      {{ t('myDay.loadError') }} <button type="button" @click="retry">{{ t('common.retry') }}</button>
    </div>
    <template v-else>
      <p data-testid="count">{{ t(repairs.length === 1 ? 'myDay.countOne' : 'myDay.countMany', { count: formatNumber(repairs.length) }) }}</p>
      <p v-if="notice" role="alert" class="notice">{{ t('repair.conflict') }}</p>
      <p v-if="!repairs.length">{{ t('myDay.empty') }}</p>
      <ul v-else class="cards">
        <li v-for="r in sorted" :key="r.id" class="card" data-testid="my-day-card">
          <div class="head">
            <RouterLink :to="`/repairs/${r.id}`" class="num">{{ r.number }}</RouterLink>
            <span class="badge-status" data-testid="status">{{ statusLabel(r.status) }}</span>
          </div>
          <p class="bike">{{ bikeName(r) }}</p>
          <p class="problem">{{ r.description }}</p>
          <p v-if="cardErrors[r.id]" role="alert" class="notice">
            {{ msg(cardErrors[r.id]) }} <RouterLink :to="`/repairs/${r.id}`">{{ t('myDay.openRepair') }}</RouterLink>
          </p>
          <button type="button" class="next-step" data-testid="next-step" :disabled="pending.has(r.id)" @click="advance(r)">
            {{ buttonLabel(r) }}
          </button>
        </li>
      </ul>
    </template>
    <div class="sr-only" aria-live="polite" data-testid="announcement">{{ msg(announcement) }}</div>
  </div>
</template>

<style scoped>
.my-day { font-size: 1rem; max-width: 40rem; margin: 0 auto; }
h1 { margin: 0 0 0.75rem; }
.mechanic { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
.mechanic select { font-size: 1rem; min-height: 48px; padding: 0 0.5rem; }
.cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
.card { border: 1px solid #b8c1cc; border-radius: 8px; padding: 0.75rem; background: #fff; }
.card p { margin: 0.25rem 0; overflow-wrap: anywhere; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.num { display: inline-flex; align-items: center; min-height: 44px; min-width: 44px; font-weight: bold; color: #1b2a41; }
.badge-status { background: #eef1f5; border-radius: 999px; padding: 0.15rem 0.6rem; font-weight: 600; }
.notice { background: #fff4e5; border: 1px solid #c77700; border-radius: 6px; padding: 0.5rem; color: #5a3300; }
.notice a, .notice button { display: inline-flex; align-items: center; min-height: 44px; min-width: 44px; font-size: 1rem; }
.next-step { display: block; width: 100%; min-height: 56px; margin-top: 0.5rem; font-size: 1.125rem; font-weight: bold; border: 0; border-radius: 8px; background: #1b2a41; color: #fff; cursor: pointer; }
.next-step:disabled { opacity: 0.6; cursor: progress; }
.next-step:focus-visible, .num:focus-visible, select:focus-visible { outline: 3px solid #ffb703; outline-offset: 2px; }
</style>
