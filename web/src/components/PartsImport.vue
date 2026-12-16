<script setup lang="ts">
import { computed, ref } from 'vue'
import { classifyRows, MAX_CSV_BYTES, parseParts, toCsv, type ClassifiedRow } from '../csv'
import { createPart, formatPrice, listParts, updatePart } from '../parts'
import { failure, formatNumber, msg, t, type Msg, type MessageKey } from '../i18n'

const emit = defineEmits<{ imported: [] }>()

const error = ref<Msg | null>(null)
const rows = ref<ClassifiedRow[]>([])
const failureList = ref<Msg[]>([])
const running = ref(false)
const result = ref<Msg | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const label: Record<ClassifiedRow['status'], MessageKey> = {
  new: 'import.status.new',
  changed: 'import.status.changed',
  unchanged: 'import.status.unchanged',
  invalid: 'import.status.invalid',
}
const fieldLabel: Record<string, MessageKey> = {
  name: 'import.field.name',
  price: 'import.field.price',
  stock: 'import.field.stock',
  minimum: 'import.field.minimum',
}
const count = (s: ClassifiedRow['status']) => rows.value.filter((r) => r.status === s).length
const canImport = computed(() => !running.value && (count('new') > 0 || count('changed') > 0))

function show(field: string, v: string | number) {
  return field === 'price' ? formatPrice(Number(v)) : field === 'stock' || field === 'minimum' ? formatNumber(Number(v)) : String(v)
}

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  rows.value = []
  result.value = null
  error.value = null
  failureList.value = []
  if (!file) return
  if (file.size > MAX_CSV_BYTES) {
    error.value = { key: 'import.error.tooLarge' }
    input.value = ''
    return
  }
  try {
    const parsed = parseParts(await file.text())
    if (parsed.error !== undefined) {
      error.value = { key: parsed.issue.key, params: parsed.issue.params }
    } else {
      rows.value = classifyRows(parsed.rows, await listParts(false))
    }
  } catch (e) {
    error.value = failure(e, 'import.error.read')
  }
  input.value = ''
}

async function runImport() {
  if (running.value) return
  running.value = true
  let added = 0
  let changed = 0
  let skipped = 0
  const unchanged = count('unchanged')
  const failures: Msg[] = []
  try {
    for (const r of rows.value) {
      if (!r.part) {
        skipped++
        continue
      }
      try {
        if (r.status === 'new') {
          await createPart(r.part)
          added++
        } else if (r.status === 'changed' && r.existing) {
          await updatePart(r.existing.id, r.part)
          changed++
        }
      } catch (e) {
        skipped++
        failures.push({ key: 'import.lineFailed', params: { line: r.line, reason: e instanceof Error ? e.message : t('import.failed') } })
      }
    }
  } finally {
    running.value = false
  }
  rows.value = []
  result.value = { key: 'import.result', params: { added, changed, skipped, unchanged } }
  failureList.value = failures
  emit('imported')
}

async function exportCsv() {
  error.value = null
  try {
    const blob = new Blob([toCsv(await listParts(false))], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'parts.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  } catch (e) {
    error.value = failure(e, 'import.error.export')
  }
}
</script>

<template>
  <section :aria-label="t('import.section')" class="csv">
    <label class="file">
      {{ t('import.file') }}
      <input ref="fileInput" type="file" accept=".csv,text/csv" data-testid="csv-file" @change="onFile" />
    </label>
    <button type="button" @click="exportCsv">{{ t('import.export') }}</button>
    <p v-if="error || failureList.length" role="alert">{{ [error, ...failureList].filter(Boolean).map((m) => msg(m)).join('; ') }}</p>
    <p v-if="result" role="status">{{ msg(result) }}</p>
    <div v-if="rows.length" data-testid="csv-preview">
      <p>
        {{ t('import.preview', { new: formatNumber(count('new')), changed: formatNumber(count('changed')), unchanged: formatNumber(count('unchanged')), invalid: formatNumber(count('invalid')) }) }}
      </p>
      <table>
        <thead>
          <tr><th>{{ t('import.col.line') }}</th><th>{{ t('parts.col.sku') }}</th><th>{{ t('parts.col.name') }}</th><th>{{ t('import.col.status') }}</th><th>{{ t('import.col.details') }}</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.line" :data-status="r.status">
            <td>{{ r.line }}</td>
            <td>{{ r.part?.sku }}</td>
            <td>{{ r.part?.name }}</td>
            <td>{{ t(label[r.status]) }}</td>
            <td>
              <template v-if="r.status === 'invalid'">{{ t('import.line', { line: r.line }) }}: {{ r.issue ? t(r.issue.key, r.issue.params) : r.error }}</template>
              <template v-else-if="r.status === 'changed'">
                <span v-for="c in r.changes" :key="c.field" class="change">
                  {{ t(fieldLabel[c.field]) }}: {{ show(c.field, c.from) }} → {{ show(c.field, c.to) }}
                </span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <button type="button" :disabled="!canImport" @click="runImport">{{ t('import.run') }}</button>
    </div>
  </section>
</template>

<style scoped>
.csv { margin: 1rem 0; }
.file { margin-right: 1rem; }
.change { display: block; white-space: pre-wrap; }
td { white-space: pre-wrap; }
table { border-collapse: collapse; margin: 0.5rem 0; }
th, td { border-bottom: 1px solid #ccc; padding: 0.3rem 0.6rem; text-align: left; }
</style>
