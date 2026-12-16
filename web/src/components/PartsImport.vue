<script setup lang="ts">
import { computed, ref } from 'vue'
import { classifyRows, MAX_CSV_BYTES, parseParts, toCsv, type ClassifiedRow } from '../csv'
import { createPart, formatPrice, listParts, updatePart } from '../parts'

const emit = defineEmits<{ imported: [] }>()

const error = ref('')
const rows = ref<ClassifiedRow[]>([])
const running = ref(false)
const result = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

const label: Record<ClassifiedRow['status'], string> = {
  new: 'New',
  changed: 'Changed',
  unchanged: 'Unchanged',
  invalid: 'Invalid',
}
const count = (s: ClassifiedRow['status']) => rows.value.filter((r) => r.status === s).length
const canImport = computed(() => !running.value && (count('new') > 0 || count('changed') > 0))

function show(field: string, v: string | number) {
  return field === 'price' ? formatPrice(Number(v)) : String(v)
}

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  rows.value = []
  result.value = ''
  error.value = ''
  if (!file) return
  if (file.size > MAX_CSV_BYTES) {
    error.value = 'File is too large (maximum 1 MB).'
    input.value = ''
    return
  }
  try {
    const parsed = parseParts(await file.text())
    if (parsed.error !== undefined) {
      error.value = parsed.error
    } else {
      rows.value = classifyRows(parsed.rows, await listParts(false))
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not read the file.'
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
  const failures: string[] = []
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
        failures.push(`Line ${r.line}: ${e instanceof Error ? e.message : 'failed'}`)
      }
    }
  } finally {
    running.value = false
  }
  rows.value = []
  result.value = `Added ${added}, changed ${changed}, skipped ${skipped}, unchanged ${unchanged}`
  error.value = failures.join('; ')
  emit('imported')
}

async function exportCsv() {
  error.value = ''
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
    error.value = e instanceof Error ? e.message : 'Could not export parts.'
  }
}
</script>

<template>
  <section aria-label="CSV import and export" class="csv">
    <label class="file">
      Import CSV
      <input ref="fileInput" type="file" accept=".csv,text/csv" data-testid="csv-file" @change="onFile" />
    </label>
    <button type="button" @click="exportCsv">Export CSV</button>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="result" role="status">{{ result }}</p>
    <div v-if="rows.length" data-testid="csv-preview">
      <p>
        Preview: {{ count('new') }} new, {{ count('changed') }} changed, {{ count('unchanged') }} unchanged,
        {{ count('invalid') }} invalid
      </p>
      <table>
        <thead>
          <tr><th>Line</th><th>SKU</th><th>Name</th><th>Status</th><th>Details</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.line" :data-status="r.status">
            <td>{{ r.line }}</td>
            <td>{{ r.part?.sku }}</td>
            <td>{{ r.part?.name }}</td>
            <td>{{ label[r.status] }}</td>
            <td>
              <template v-if="r.status === 'invalid'">Line {{ r.line }}: {{ r.error }}</template>
              <template v-else-if="r.status === 'changed'">
                <span v-for="c in r.changes" :key="c.field" class="change">
                  {{ c.field }}: {{ show(c.field, c.from) }} → {{ show(c.field, c.to) }}
                </span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <button type="button" :disabled="!canImport" @click="runImport">Import</button>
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
