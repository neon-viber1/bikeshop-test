<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { BIKE_TYPES, fetchBikes, fetchCustomers, type Bike, type Customer } from '../api'
import { bikeTypeLabel, formatNumber, t } from '../i18n'
import { ariaSort, nextSort, parseQuery, toQuery, type ListState } from '../listQuery'

const route = useRoute()
const router = useRouter()

const state = computed(() => parseQuery(route.query))
const searchText = ref(state.value.q)

const status = ref<'loading' | 'ready' | 'empty' | 'error'>('loading')
const bikes = ref<Bike[]>([])
const total = ref(0)
const pageSize = ref(20)
const customers = ref<Record<string, Customer>>({})

let requestId = 0
let controller: AbortController | null = null
let debounce: ReturnType<typeof setTimeout> | undefined
let typing = false

async function load() {
  const id = ++requestId
  controller?.abort()
  const ctl = (controller = new AbortController())
  status.value = 'loading'
  const s = state.value
  try {
    const [page, list] = await Promise.all([
      fetchBikes(s, ctl.signal),
      Object.keys(customers.value).length ? Promise.resolve(null) : fetchCustomers(ctl.signal),
    ])
    if (id !== requestId) return
    if (list) customers.value = Object.fromEntries(list.map((c) => [c.id, c]))
    bikes.value = page.items
    total.value = page.total
    pageSize.value = page.pageSize
    status.value = page.items.length === 0 ? 'empty' : 'ready'
  } catch (e) {
    if (id !== requestId) return
    if (e instanceof DOMException && e.name === 'AbortError') return
    status.value = 'error'
  }
}

watch(() => route.query, () => {
  if (route.path !== '/customers') return
  // keep the input in step with the URL (Back/Forward, shared links)
  if (!typing) searchText.value = state.value.q
  load()
}, { immediate: true })

onBeforeUnmount(() => {
  clearTimeout(debounce)
  controller?.abort()
  requestId++
})

function go(next: ListState) {
  router.push({ query: toQuery(next) })
}

function onSearch() {
  clearTimeout(debounce)
  typing = true
  debounce = setTimeout(() => {
    typing = false
    if (searchText.value !== state.value.q) go({ ...state.value, q: searchText.value, customerId: '', page: 1 })
  }, 250)
}
function onType(e: Event) {
  clearTimeout(debounce)
  typing = false
  go({ ...state.value, type: (e.target as HTMLSelectElement).value, page: 1 })
}
function sortBy(column: string) {
  clearTimeout(debounce)
  typing = false
  go({ ...state.value, sort: nextSort(state.value.sort, column), page: 1 })
}
function setPage(p: number) {
  go({ ...state.value, page: p })
}

const range = computed(() => {
  const of = (range: string) => t('customers.range', { range, total: formatNumber(total.value) })
  if (total.value === 0) return of(formatNumber(0))
  const start = (state.value.page - 1) * pageSize.value + 1
  const end = Math.min(state.value.page * pageSize.value, total.value)
  if (start > total.value) return of(formatNumber(0))
  return of(`${formatNumber(start)}-${formatNumber(end)}`)
})
const hasNext = computed(() => state.value.page * pageSize.value < total.value)
const canPrev = computed(() => state.value.page > 1)
// Customers matching the search text, also those without a bike (the table lists bikes only)
const matchingCustomers = computed(() => {
  const q = state.value.q.trim().toLowerCase()
  if (state.value.customerId) {
    const c = customers.value[state.value.customerId]
    return c ? [c] : []
  }
  if (!q) return []
  const digits = q.replace(/\D/g, '')
  return Object.values(customers.value)
    .filter((c) =>
      [c.name, c.phone, c.email ?? ''].some((v) => v.toLowerCase().includes(q)) ||
      (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits)))
    .sort((a, b) => a.name.localeCompare(b.name))
})
const arrow = (col: string) => (state.value.sort === col ? '▲' : state.value.sort === '-' + col ? '▼' : '')
</script>

<template>
  <h1>{{ t('customers.title') }}</h1>

  <div class="controls">
    <label>{{ t('customers.search') }}
      <input type="search" v-model="searchText" @input="onSearch" />
    </label>
    <label>{{ t('customers.type') }}
      <select :value="state.type" @change="onType">
        <option value="">{{ t('customers.allTypes') }}</option>
        <option v-for="type in BIKE_TYPES" :key="type" :value="type">{{ bikeTypeLabel(type) }}</option>
      </select>
    </label>
  </div>

  <section v-if="matchingCustomers.length" :aria-label="t('customers.matching')" class="matches">
    <h2>{{ state.customerId ? t('customers.selected') : t('customers.matching') }}</h2>
    <ul>
      <li v-for="c in matchingCustomers" :key="c.id" data-testid="matching-customer">
        <strong>{{ c.name }}</strong> · {{ c.phone }}<template v-if="c.email"> · {{ c.email }}</template>
      </li>
    </ul>
    <p v-if="state.customerId">{{ t('customers.onlyThis') }}
      <button type="button" @click="go({ ...state, customerId: '', page: 1 })">{{ t('customers.showAll') }}</button></p>
  </section>

  <p v-if="status === 'loading'" role="status">{{ t('common.loading') }}</p>
  <div v-else-if="status === 'error'" role="alert" class="error">
    <p>{{ t('customers.loadError') }}</p>
    <button type="button" @click="load">{{ t('common.retry') }}</button>
  </div>
  <p v-else-if="status === 'empty'" role="status">{{ t('customers.empty') }}</p>

  <table v-if="status === 'ready'">
    <thead>
      <tr>
        <th scope="col" :aria-sort="ariaSort(state.sort, 'customer')">
          <button type="button" @click="sortBy('customer')">{{ t('customers.col.customer') }} <span aria-hidden="true">{{ arrow('customer') }}</span></button>
        </th>
        <th scope="col">{{ t('customers.col.phone') }}</th>
        <th scope="col" :aria-sort="ariaSort(state.sort, 'brand')">
          <button type="button" @click="sortBy('brand')">{{ t('customers.col.brand') }} <span aria-hidden="true">{{ arrow('brand') }}</span></button>
        </th>
        <th scope="col">{{ t('customers.col.model') }}</th>
        <th scope="col">{{ t('customers.col.type') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="b in bikes" :key="b.id">
        <td>{{ customers[b.customerId]?.name ?? '' }}</td>
        <td>{{ customers[b.customerId]?.phone ?? '' }}</td>
        <td>{{ b.brand }}</td>
        <td>{{ b.model }}</td>
        <td>{{ bikeTypeLabel(b.type) }}</td>
      </tr>
    </tbody>
  </table>

  <div class="pager">
    <button type="button" :disabled="!canPrev" @click="setPage(state.page - 1)">{{ t('common.previous') }}</button>
    <span data-testid="range" aria-live="polite">{{ status === 'error' ? '' : range }}</span>
    <button type="button" :disabled="!hasNext" @click="setPage(state.page + 1)">{{ t('common.next') }}</button>
  </div>
</template>

<style scoped>
.controls { display: flex; gap: 1rem; margin: 1rem 0; }
.controls label { display: flex; flex-direction: column; font-size: 0.875rem; gap: 0.25rem; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid #ddd; }
th button { font: inherit; font-weight: bold; background: none; border: 0; cursor: pointer; padding: 0; }
.pager { display: flex; gap: 1rem; align-items: center; margin-top: 1rem; }
button:disabled { opacity: 0.5; cursor: not-allowed; }
.matches h2 { font-size: 1rem; margin: 0 0 0.25rem; }
.matches ul { margin: 0 0 1rem; padding-left: 1.25rem; }
.error { color: #b00020; }
</style>
