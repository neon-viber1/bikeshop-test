<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { search, type SearchResult } from '../api'
import { statusLabel } from '../repairStatus'
import { t } from '../i18n'

const MIN_CHARS = 2
const DEBOUNCE_MS = 150

type Group = 'repairs' | 'bikes' | 'customers'
interface Option { id: string; group: Group; text: string; context: string; to: RouteLocationRaw }

const router = useRouter()
const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const text = ref('')
const open = ref(false)
const state = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const result = ref<SearchResult | null>(null)
const active = ref(-1)
const asked = ref('')

let seq = 0
let controller: AbortController | null = null
let timer: ReturnType<typeof setTimeout> | undefined

const query = computed(() => text.value.trim())

const options = computed<Option[]>(() => {
  const r = result.value
  if (!r) return []
  return [
    ...r.repairs.map((x) => ({
      id: `gs-r-${x.id}`, group: 'repairs' as Group, text: x.number,
      context: [x.description, statusLabel(x.status), `${x.bike.brand} ${x.bike.model}`, x.customer.name].join(' · '),
      to: `/repairs/${x.id}`,
    })),
    ...r.bikes.map((x) => ({
      id: `gs-b-${x.id}`, group: 'bikes' as Group, text: `${x.brand} ${x.model}`,
      context: [x.frameNumber, x.customer.name].join(' · '),
      to: { path: '/customers', query: { q: x.frameNumber } },
    })),
    ...r.customers.map((x) => ({
      id: `gs-c-${x.id}`, group: 'customers' as Group, text: x.name,
      context: [x.phone, x.email].filter(Boolean).join(' · '),
      to: { path: '/customers', query: { q: x.name, customerId: x.id } },
    })),
  ]
})
const groups = computed(() =>
  (['repairs', 'bikes', 'customers'] as Group[])
    .map((g) => ({ name: g, items: options.value.filter((o) => o.group === g) }))
    .filter((g) => g.items.length),
)
const activeId = computed(() => options.value[active.value]?.id)
const showPanel = computed(() => open.value && state.value !== 'idle')

function cancel() {
  clearTimeout(timer)
  controller?.abort()
  controller = null
  seq++
}

async function run() {
  const q = query.value
  const my = ++seq
  controller?.abort()
  const ctl = (controller = new AbortController())
  asked.value = q
  state.value = 'loading'
  active.value = -1
  try {
    const r = await search(q, ctl.signal)
    if (my !== seq) return
    result.value = r
    state.value = 'ready'
  } catch (e) {
    if (my !== seq) return
    if (e instanceof DOMException && e.name === 'AbortError') return
    result.value = null
    state.value = 'error'
  }
}

function onInput() {
  open.value = true
  cancel()
  if (query.value.length < MIN_CHARS) {
    state.value = 'idle'
    result.value = null
    active.value = -1
    return
  }
  state.value = 'loading'
  timer = setTimeout(run, DEBOUNCE_MS)
}

function close() {
  cancel()
  text.value = ''
  result.value = null
  state.value = 'idle'
  active.value = -1
  open.value = false
}

function choose(o: Option | undefined) {
  if (!o) return
  const to = o.to
  close()
  router.push(to)
}

function move(delta: number) {
  const n = options.value.length
  if (!n) return
  open.value = true
  if (active.value < 0) active.value = delta > 0 ? 0 : n - 1
  else active.value = (active.value + delta + n) % n
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  else if (e.key === 'Enter') {
    if (state.value === 'ready' && options.value.length) {
      e.preventDefault()
      choose(options.value[active.value >= 0 ? active.value : 0])
    }
  } else if (e.key === 'Escape') { close() }
}

function onGlobalKey(e: KeyboardEvent) {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
  const t = e.target as HTMLElement | null
  if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
  e.preventDefault()
  input.value?.focus()
}
function onDocClick(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKey)
  document.addEventListener('mousedown', onDocClick)
})
onBeforeUnmount(() => {
  cancel()
  document.removeEventListener('keydown', onGlobalKey)
  document.removeEventListener('mousedown', onDocClick)
})
</script>

<template>
  <div ref="root" class="global-search" role="search">
    <input
      ref="input"
      v-model="text"
      type="text"
      role="combobox"
      :aria-label="t('search.label')"
      aria-autocomplete="list"
      aria-controls="gs-listbox"
      :aria-expanded="showPanel && state === 'ready' && options.length > 0"
      :aria-activedescendant="activeId"
      :placeholder="t('search.placeholder')"
      autocomplete="off"
      @input="onInput"
      @focus="open = state !== 'idle'"
      @keydown="onKeydown"
    />
    <div v-if="showPanel" class="gs-panel">
      <p v-if="state === 'loading'" role="status" class="gs-note">{{ t('common.loading') }}</p>
      <div v-else-if="state === 'error'" role="alert" class="gs-note">
        {{ t('search.failed') }}
        <button type="button" @click="run">{{ t('common.retry') }}</button>
      </div>
      <p v-else-if="!options.length" role="status" class="gs-note">{{ t('search.none', { query: asked }) }}</p>
      <ul v-else id="gs-listbox" role="listbox" :aria-label="t('search.results')" class="gs-list">
        <template v-for="g in groups" :key="g.name">
          <li role="presentation" class="gs-group">{{ t(`search.group.${g.name}`) }}</li>
          <li
            v-for="o in g.items"
            :id="o.id"
            :key="o.id"
            role="option"
            :aria-selected="o.id === activeId"
            :class="{ active: o.id === activeId }"
            @mousedown.prevent
            @click="choose(o)"
          >
            <strong>{{ o.text }}</strong>
            <span class="gs-context">{{ o.context }}</span>
          </li>
        </template>
      </ul>
    </div>
  </div>
</template>

<style>
.global-search { position: relative; }
.global-search input { width: 18rem; padding: 0.3rem 0.5rem; }
.gs-panel { position: absolute; right: 0; top: 100%; margin-top: 0.25rem; width: 28rem; max-width: 90vw; background: #fff; color: #111; border: 1px solid #ccc; border-radius: 4px; box-shadow: 0 4px 12px rgba(0,0,0,.2); z-index: 10; max-height: 70vh; overflow: auto; }
.gs-note { margin: 0; padding: 0.6rem 0.75rem; }
.gs-list { list-style: none; margin: 0; padding: 0; }
.gs-group { padding: 0.3rem 0.75rem; font-size: 0.75rem; text-transform: uppercase; background: #eef1f5; color: #445; }
.gs-list [role='option'] { padding: 0.4rem 0.75rem; cursor: pointer; display: flex; flex-direction: column; }
.gs-list [role='option'].active, .gs-list [role='option']:hover { background: #dbe8ff; }
.gs-context { font-size: 0.85rem; color: #444; }
</style>
