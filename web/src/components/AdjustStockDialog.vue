<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { adjustStock, type Part } from '../parts'
import { failure, formatNumber, msg, t, type Msg } from '../i18n'

const props = defineProps<{ part: Part }>()
const emit = defineEmits<{ (e: 'saved', part: Part): void; (e: 'close'): void }>()

const dialog = ref<HTMLElement | null>(null)
const amountInput = ref<HTMLInputElement | null>(null)
const amount = ref<string | number>('')
const reason = ref('')
const error = ref<Msg | null>(null)
const busy = ref(false)

onMounted(async () => {
  await nextTick()
  amountInput.value?.focus()
})

function focusables(): HTMLElement[] {
  if (!dialog.value) return []
  return Array.from(
    dialog.value.querySelectorAll<HTMLElement>('input, textarea, button, select, [tabindex]'),
  ).filter((el) => !el.hasAttribute('disabled') && el.tabIndex >= 0)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    // Closing mid-request would drop the result, leaving the table stale.
    if (!busy.value) emit('close')
    return
  }
  if (e.key !== 'Tab') return
  const items = focusables()
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  if (!dialog.value?.contains(active)) {
    e.preventDefault()
    first.focus()
  } else if (e.shiftKey && active === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

async function submit() {
  if (busy.value) return
  const text = String(amount.value).trim()
  if (!/^[+-]?\d+$/.test(text) || Number(text) === 0) {
    error.value = { key: 'adjust.error.amount' }
    return
  }
  if (!reason.value.trim()) {
    error.value = { key: 'adjust.error.reason' }
    return
  }
  error.value = null
  busy.value = true
  try {
    const updated = await adjustStock(props.part.id, Number(text), reason.value.trim())
    emit('saved', updated)
  } catch (e) {
    error.value = failure(e, 'adjust.error.failed')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="backdrop">
    <div
      ref="dialog"
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="adjust-title"
      @keydown="onKeydown"
    >
      <h2 id="adjust-title">{{ t('adjust.title', { sku: part.sku }) }}</h2>
      <p>{{ t('adjust.current', { name: part.name, stock: formatNumber(part.stock) }) }}</p>
      <form novalidate @submit.prevent="submit">
        <p>
          <label for="adjust-amount">{{ t('adjust.amount') }}</label><br />
          <input id="adjust-amount" ref="amountInput" v-model="amount" type="number" step="1" required />
        </p>
        <p>
          <label for="adjust-reason">{{ t('adjust.reason') }}</label><br />
          <input id="adjust-reason" v-model="reason" type="text" required />
        </p>
        <p v-if="error" role="alert" class="error">{{ msg(error) }}</p>
        <p class="actions">
          <button type="submit" :disabled="busy">{{ t('common.save') }}</button>
          <button type="button" :disabled="busy" @click="emit('close')">{{ t('common.cancel') }}</button>
        </p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); display: flex; align-items: center; justify-content: center; }
.dialog { background: #fff; padding: 1.5rem; border-radius: 8px; min-width: 20rem; }
.error { color: #8a1111; font-weight: bold; }
.actions { display: flex; gap: 0.5rem; }
</style>
