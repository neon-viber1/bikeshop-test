<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, decideQuote, getPublicQuote, type PublicQuote } from '../api'

const route = useRoute()
const code = computed(() => String(route.params.code))
const quote = ref<PublicQuote | null>(null)
const loading = ref(true)
const notFound = ref(false)
const loadError = ref('')
const actionError = ref('')
const remark = ref('')
const busy = ref(false)
let seq = 0

const euro = (cents: number) => '€' + (cents / 100).toFixed(2)

async function load() {
  const my = ++seq
  loading.value = true
  notFound.value = false
  loadError.value = ''
  quote.value = null
  try {
    const q = await getPublicQuote(code.value)
    if (my === seq) quote.value = q
  } catch (e) {
    if (my !== seq) return
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else loadError.value = e instanceof Error ? e.message : 'Could not load the quote'
  } finally {
    if (my === seq) loading.value = false
  }
}

async function decide(decision: 'approve' | 'decline') {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    quote.value = await decideQuote(code.value, decision, remark.value)
  } catch (e) {
    actionError.value = e instanceof Error ? e.message : 'Could not save your answer'
    try { quote.value = await getPublicQuote(code.value) } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
}

watch(code, load, { immediate: true })
</script>

<template>
  <div class="quote">
    <p v-if="loading" role="status">Loading quote…</p>
    <section v-else-if="notFound">
      <h1>Quote not found</h1>
      <p>This link is not valid. It may have been replaced by a newer quote; ask the workshop for the current link.</p>
    </section>
    <section v-else-if="loadError" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" @click="load">Retry</button>
    </section>
    <article v-else-if="quote">
      <h1>Quote for repair {{ quote.number }}</h1>
      <p data-testid="quote-bike">{{ quote.bike }}</p>
      <h2>Problem</h2>
      <p data-testid="quote-description">{{ quote.description }}</p>

      <h2>Parts and labour</h2>
      <table data-testid="quote-lines" aria-label="Quote lines">
        <thead><tr><th>Part</th><th>Unit price</th><th>Quantity</th><th>Total</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in quote.lines" :key="i" data-testid="quote-line">
            <td>{{ l.name }}</td><td>{{ euro(l.unitPriceCents) }}</td><td>{{ l.quantity }}</td><td>{{ euro(l.lineTotalCents) }}</td>
          </tr>
          <tr v-if="!quote.lines.length"><td colspan="4">No parts</td></tr>
        </tbody>
      </table>
      <dl class="sums">
        <dt>Parts</dt><dd data-testid="quote-parts">{{ euro(quote.partsCents) }}</dd>
        <dt>Labour ({{ quote.labourMinutes }} min)</dt><dd data-testid="quote-labour">{{ euro(quote.labourCents) }}</dd>
        <dt>Subtotal</dt><dd data-testid="quote-subtotal">{{ euro(quote.subtotalCents) }}</dd>
        <dt>VAT 21%</dt><dd data-testid="quote-vat">{{ euro(quote.vatCents) }}</dd>
        <dt><strong>Total incl. VAT</strong></dt><dd><strong data-testid="quote-total">{{ euro(quote.totalCents) }}</strong></dd>
      </dl>

      <p v-if="actionError" role="alert" class="error" data-testid="quote-error">{{ actionError }}</p>

      <section v-if="quote.status === 'approved'" role="status" data-testid="quote-outcome">
        <h2>Approved</h2>
        <p>Thank you, you approved this quote.</p>
        <p v-if="!quote.current" data-testid="quote-outdated">The repair has changed since you approved it, so this approval no longer counts. The workshop will send a new quote.</p>
        <p v-if="quote.remark" data-testid="quote-remark-shown">Your remark: {{ quote.remark }}</p>
      </section>
      <section v-else-if="quote.status === 'declined'" role="status" data-testid="quote-outcome">
        <h2>Declined</h2>
        <p>You declined this quote.</p>
        <p v-if="quote.remark" data-testid="quote-remark-shown">Your remark: {{ quote.remark }}</p>
      </section>
      <section v-else-if="!quote.open" role="status" data-testid="quote-outcome">
        <h2>No longer open</h2>
        <p data-testid="quote-outdated">This quote can no longer be answered because the repair changed or closed. Ask the workshop for a new quote.</p>
      </section>
      <form v-else @submit.prevent>
        <label>Remark (optional)
          <textarea v-model="remark" rows="3" maxlength="500" data-testid="quote-remark"></textarea>
        </label>
        <div class="buttons">
          <button type="button" :disabled="busy" data-testid="approve-quote" @click="decide('approve')">Approve</button>
          <button type="button" :disabled="busy" data-testid="decline-quote" @click="decide('decline')">Decline</button>
        </div>
      </form>
    </article>
  </div>
</template>

<style scoped>
.quote { max-width: 40rem; margin: 0 auto; }
table { border-collapse: collapse; margin-bottom: 1rem; width: 100%; }
th, td { border: 1px solid #ccc; padding: 0.25rem 0.5rem; text-align: left; }
.sums { display: grid; grid-template-columns: 1fr max-content; gap: 0.25rem 1rem; }
.sums dd { margin: 0; text-align: right; }
.error { color: #a00; }
textarea { display: block; width: 100%; box-sizing: border-box; margin: 0.25rem 0 0.75rem; }
.buttons { display: flex; gap: 0.5rem; }
</style>
