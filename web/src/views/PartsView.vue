<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'
import AdjustStockDialog from '../components/AdjustStockDialog.vue'
import PartsImport from '../components/PartsImport.vue'
import { formatPrice, isLow, listParts, type Part } from '../parts'
import { refreshLowCount } from '../partsStore'
import { failure, formatNumber, msg, t, type Msg } from '../i18n'

const parts = ref<Part[]>([])
const lowOnly = ref(false)
const loading = ref(true)
const error = ref<Msg | null>(null)
const adjusting = ref<Part | null>(null)
const filterBox = ref<HTMLInputElement | null>(null)
let opener: HTMLElement | null = null

async function load() {
  loading.value = true
  error.value = null
  try {
    parts.value = await listParts(lowOnly.value)
  } catch (e) {
    error.value = failure(e, 'parts.loadError')
  } finally {
    loading.value = false
  }
}

onMounted(load)
watch(lowOnly, load)

function open(part: Part, ev: Event) {
  opener = ev.currentTarget as HTMLElement
  adjusting.value = part
}

async function close() {
  adjusting.value = null
  await nextTick()
  // With "Low stock only" on, a saved part that is no longer low leaves the
  // table, so its button is gone: fall back to the filter checkbox.
  if (opener?.isConnected) opener.focus()
  else filterBox.value?.focus()
}

function onSaved(updated: Part) {
  const i = parts.value.findIndex((p) => p.id === updated.id)
  if (i >= 0) parts.value[i] = updated
  if (lowOnly.value) parts.value = parts.value.filter(isLow)
  void refreshLowCount()
  void close()
}
</script>

<template>
  <h1>{{ t('parts.title') }}</h1>
  <PartsImport @imported="load(); refreshLowCount()" />
  <label><input ref="filterBox" v-model="lowOnly" type="checkbox" /> {{ t('parts.lowOnly') }}</label>
  <p v-if="error" role="alert">{{ msg(error) }}</p>
  <p v-else-if="loading && parts.length === 0">{{ t('common.loading') }}</p>
  <table v-else>
    <thead>
      <tr>
        <th>{{ t('parts.col.sku') }}</th>
        <th>{{ t('parts.col.name') }}</th>
        <th>{{ t('parts.col.price') }}</th>
        <th>{{ t('parts.col.stock') }}</th>
        <th>{{ t('parts.col.minimum') }}</th>
        <th>{{ t('parts.col.actions') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="p in parts" :key="p.id" :class="{ low: isLow(p) }" :data-sku="p.sku">
        <td>{{ p.sku }}</td>
        <td>{{ p.name }}</td>
        <td>{{ formatPrice(p.priceCents) }}</td>
        <td data-col="stock">
          <span data-testid="stock">{{ formatNumber(p.stock) }}</span>
          <span v-if="isLow(p)" class="low-flag"><span aria-hidden="true">⚠</span> {{ t('parts.low') }}</span>
        </td>
        <td>{{ formatNumber(p.minimumStock) }}</td>
        <td><button type="button" @click="open(p, $event)">{{ t('parts.adjust') }}</button></td>
      </tr>
    </tbody>
  </table>
  <AdjustStockDialog v-if="adjusting" :part="adjusting" @saved="onSaved" @close="close" />
</template>

<style scoped>
table { border-collapse: collapse; margin-top: 1rem; }
th, td { border-bottom: 1px solid #ccc; padding: 0.4rem 0.8rem; text-align: left; }
tr.low { background: #fff4e5; }
.low-flag { margin-left: 0.5rem; font-weight: bold; color: #8a4b00; }
</style>
