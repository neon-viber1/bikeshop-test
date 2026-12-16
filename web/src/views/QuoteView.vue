<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError, decideQuote, getPublicQuote, type PublicQuote } from '../api'
import { failure, formatMoney, formatNumber, msg, t, type Msg } from '../i18n'

const route = useRoute()
const code = computed(() => String(route.params.code))
const quote = ref<PublicQuote | null>(null)
const loading = ref(true)
const notFound = ref(false)
const loadError = ref<Msg | null>(null)
const actionError = ref<Msg | null>(null)
const remark = ref('')
const busy = ref(false)
let seq = 0

const euro = formatMoney

async function load() {
  const my = ++seq
  loading.value = true
  notFound.value = false
  loadError.value = null
  quote.value = null
  try {
    const q = await getPublicQuote(code.value)
    if (my === seq) quote.value = q
  } catch (e) {
    if (my !== seq) return
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else loadError.value = failure(e, 'quote.error.load')
  } finally {
    if (my === seq) loading.value = false
  }
}

async function decide(decision: 'approve' | 'decline') {
  if (busy.value) return
  busy.value = true
  actionError.value = null
  try {
    quote.value = await decideQuote(code.value, decision, remark.value)
  } catch (e) {
    actionError.value = failure(e, 'quote.error.decide')
    try { quote.value = await getPublicQuote(code.value) } catch { /* keep current view */ }
  } finally {
    busy.value = false
  }
}

watch(code, load, { immediate: true })
</script>

<template>
  <div class="quote">
    <p v-if="loading" role="status">{{ t('quote.loading') }}</p>
    <section v-else-if="notFound">
      <h1>{{ t('quote.notFound') }}</h1>
      <p>{{ t('quote.notFoundHint') }}</p>
    </section>
    <section v-else-if="loadError" role="alert">
      <p>{{ msg(loadError) }}</p>
      <button type="button" @click="load">{{ t('common.retry') }}</button>
    </section>
    <article v-else-if="quote">
      <h1>{{ t('quote.heading', { number: quote.number }) }}</h1>
      <p data-testid="quote-bike">{{ quote.bike }}</p>
      <h2>{{ t('repair.problem') }}</h2>
      <p data-testid="quote-description">{{ quote.description }}</p>

      <h2>{{ t('repair.partsAndLabour') }}</h2>
      <table data-testid="quote-lines" :aria-label="t('quote.lines')">
        <thead><tr><th>{{ t('repair.col.part') }}</th><th>{{ t('repair.col.unitPrice') }}</th><th>{{ t('repair.col.quantity') }}</th><th>{{ t('repair.col.total') }}</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in quote.lines" :key="i" data-testid="quote-line">
            <td>{{ l.name }}</td><td>{{ euro(l.unitPriceCents) }}</td><td>{{ formatNumber(l.quantity) }}</td><td>{{ euro(l.lineTotalCents) }}</td>
          </tr>
          <tr v-if="!quote.lines.length"><td colspan="4">{{ t('quote.noParts') }}</td></tr>
        </tbody>
      </table>
      <dl class="sums">
        <dt>{{ t('repair.parts') }}</dt><dd data-testid="quote-parts">{{ euro(quote.partsCents) }}</dd>
        <dt>{{ t('quote.labour', { minutes: formatNumber(quote.labourMinutes) }) }}</dt><dd data-testid="quote-labour">{{ euro(quote.labourCents) }}</dd>
        <dt>{{ t('quote.subtotal') }}</dt><dd data-testid="quote-subtotal">{{ euro(quote.subtotalCents) }}</dd>
        <dt>{{ t('quote.vat') }}</dt><dd data-testid="quote-vat">{{ euro(quote.vatCents) }}</dd>
        <dt><strong>{{ t('quote.totalInclVat') }}</strong></dt><dd><strong data-testid="quote-total">{{ euro(quote.totalCents) }}</strong></dd>
      </dl>

      <p v-if="actionError" role="alert" class="error" data-testid="quote-error">{{ msg(actionError) }}</p>

      <section v-if="quote.status === 'approved'" role="status" data-testid="quote-outcome">
        <h2>{{ t('quote.approved') }}</h2>
        <p>{{ t('quote.approvedThanks') }}</p>
        <p v-if="!quote.current" data-testid="quote-outdated">{{ t('quote.approvalOutdated') }}</p>
        <p v-if="quote.remark" data-testid="quote-remark-shown">{{ t('quote.yourRemark', { remark: quote.remark }) }}</p>
      </section>
      <section v-else-if="quote.status === 'declined'" role="status" data-testid="quote-outcome">
        <h2>{{ t('quote.declined') }}</h2>
        <p>{{ t('quote.declinedThanks') }}</p>
        <p v-if="quote.remark" data-testid="quote-remark-shown">{{ t('quote.yourRemark', { remark: quote.remark }) }}</p>
      </section>
      <section v-else-if="!quote.open" role="status" data-testid="quote-outcome">
        <h2>{{ t('quote.closed') }}</h2>
        <p data-testid="quote-outdated">{{ t('quote.closedHint') }}</p>
      </section>
      <form v-else @submit.prevent>
        <label>{{ t('quote.remark') }}
          <textarea v-model="remark" rows="3" maxlength="500" data-testid="quote-remark"></textarea>
        </label>
        <div class="buttons">
          <button type="button" :disabled="busy" data-testid="approve-quote" @click="decide('approve')">{{ t('quote.approve') }}</button>
          <button type="button" :disabled="busy" data-testid="decline-quote" @click="decide('decline')">{{ t('quote.decline') }}</button>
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
