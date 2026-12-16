<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import * as api from '../api/checkin'
import { statusLabel } from '../repairStatus'
import { bikeTypeLabel, failure, msg, t, type MessageKey, type Msg } from '../i18n'

const BIKE_TYPES = ['city', 'road', 'mountain', 'cargo', 'electric']

const customers = ref<api.Customer[]>([])
const allBikes = ref<api.Bike[]>([])
const mechanics = ref<api.Mechanic[]>([])
const loadError = ref<Msg | null>(null)

const search = ref('')
const selectedCustomer = ref<api.Customer | null>(null)
const newCustomerMode = ref(false)
const newCustomer = reactive({ name: '', phone: '', email: '' })
const confirmDuplicate = ref(false)

const selectedBike = ref<api.Bike | null>(null)
const newBikeMode = ref(false)
const newBike = reactive({ brand: '', model: '', frameNumber: '', type: '' })
const frameConflict = ref<api.Bike | null>(null)

const description = ref('')
const mechanicId = ref('')
const urgent = ref(false)
const openRepairs = ref<api.Repair[]>([])
const ackOpen = ref(false)

const errors = reactive<Record<string, Msg>>({})
const busy = ref(false)
const submitError = ref<Msg | null>(null)
const result = ref<{ repair: api.Repair; customer: api.Customer; bike: api.Bike } | null>(null)
// ids created by an earlier attempt, so a retry never creates them twice
const createdCustomer = ref<api.Customer | null>(null)
const createdBike = ref<api.Bike | null>(null)

async function load() {
  loadError.value = null
  try {
    ;[customers.value, allBikes.value, mechanics.value] = await Promise.all([
      api.listCustomers(), api.listAllBikes(), api.listMechanics(),
    ])
  } catch (e) {
    loadError.value = (e as api.ApiError).status === 0 ? { key: 'checkin.error.unreachable' } : failure(e, 'checkin.error.load')
  }
}
onMounted(load)

const matches = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return []
  return customers.value
    .filter((c) => [c.name, c.phone, c.email].some((v) => v.toLowerCase().includes(q)))
    .slice(0, 8)
})

const customerBikes = computed(() =>
  selectedCustomer.value ? allBikes.value.filter((b) => b.customerId === selectedCustomer.value!.id) : [],
)

const digits = (s: string) => s.replace(/\D/g, '')
const duplicateCustomer = computed(() => {
  if (!newCustomerMode.value) return null
  const phone = digits(newCustomer.phone)
  const email = newCustomer.email.trim().toLowerCase()
  return (
    customers.value.find((c) => c.id !== createdCustomer.value?.id && ((phone && digits(c.phone) === phone) || (email && c.email.toLowerCase() === email))) ||
    null
  )
})

const bikeFormVisible = computed(
  () => newCustomerMode.value || (!!selectedCustomer.value && (newBikeMode.value || customerBikes.value.length === 0)),
)
const creatingBike = computed(() => bikeFormVisible.value && !selectedBike.value)

function chooseCustomer(c: api.Customer) {
  selectedCustomer.value = c
  newCustomerMode.value = false
  selectedBike.value = null
  newBikeMode.value = false
  search.value = ''
  createdCustomer.value = null
  createdBike.value = null
}
function toggleNewCustomer() {
  newCustomerMode.value = !newCustomerMode.value
  if (newCustomerMode.value) {
    selectedCustomer.value = null
    selectedBike.value = null
  }
  confirmDuplicate.value = false
}
function chooseBike(b: api.Bike) {
  selectedBike.value = b
  newBikeMode.value = false
  frameConflict.value = null
  createdBike.value = null
}
function startNewBike() {
  selectedBike.value = null
  newBikeMode.value = true
}

watch(selectedBike, async (b) => {
  openRepairs.value = []
  ackOpen.value = false
  if (!b) return
  try {
    const r = await api.listOpenRepairs(b.id)
    if (selectedBike.value?.id === b.id) openRepairs.value = r
  } catch { /* the check-in itself will surface server problems */ }
})
watch(duplicateCustomer, () => (confirmDuplicate.value = false))

function useExistingCustomer() {
  if (duplicateCustomer.value) chooseCustomer(duplicateCustomer.value)
}

// Deletes the customer this page created for the check-in while no bike exists for it yet.
// Returns false when the delete failed, in which case the customer is kept in createdCustomer.
async function discardCreatedCustomer(): Promise<boolean> {
  const made = createdCustomer.value
  if (!made || createdBike.value) return true
  try {
    await api.deleteCustomer(made.id)
  } catch (e) {
    if ((e as api.ApiError).status !== 404) return false
  }
  customers.value = customers.value.filter((c) => c.id !== made.id)
  createdCustomer.value = null
  return true
}

async function useConflictingBike() {
  const b = frameConflict.value
  if (!b) return
  // The owner may have been registered after this page loaded its customers: refresh before giving up.
  let owner = customers.value.find((c) => c.id === b.customerId)
  if (!owner) {
    try {
      const fresh = await api.listCustomers()
      owner = fresh.find((c) => c.id === b.customerId)
      if (owner) customers.value = fresh.concat(customers.value.filter((c) => !fresh.some((f) => f.id === c.id)))
    } catch { /* reported below */ }
  }
  if (!owner) {
    submitError.value = { key: 'checkin.error.owner' }
    return
  }
  if (!(await discardCreatedCustomer())) {
    submitError.value = { key: 'checkin.error.remove' }
    return
  }
  chooseCustomer(owner)
  chooseBike(b)
  if (!allBikes.value.some((x) => x.id === b.id)) allBikes.value.push(b)
  delete errors.frameNumber
}

const fieldIds: Record<string, string> = {
  customer: 'find-customer', name: 'cust-name', phone: 'cust-phone', email: 'cust-email',
  brand: 'bike-brand', model: 'bike-model', frameNumber: 'bike-frame', type: 'bike-type',
  description: 'repair-description',
}

function validEmail(e: string) {
  return /^[^\s@]+@[^\s@.][^\s@]*\.[^\s@.]+$/.test(e)
}

function validate(): string[] {
  const bad: string[] = []
  const fail = (k: string, key: MessageKey) => { errors[k] = { key }; bad.push(k) }
  if (!newCustomerMode.value && !selectedCustomer.value) fail('customer', 'checkin.error.customer')
  if (newCustomerMode.value) {
    if (!newCustomer.name.trim()) fail('name', 'checkin.error.name')
    if (!newCustomer.phone.trim()) fail('phone', 'checkin.error.phone')
    if (newCustomer.email.trim() && !validEmail(newCustomer.email.trim())) fail('email', 'checkin.error.email')
  }
  if (selectedCustomer.value && !selectedBike.value && !bikeFormVisible.value) fail('bike', 'checkin.error.bike')
  if (creatingBike.value) {
    if (!newBike.brand.trim()) fail('brand', 'checkin.error.brand')
    if (!newBike.model.trim()) fail('model', 'checkin.error.model')
    if (!newBike.frameNumber.trim()) fail('frameNumber', 'checkin.error.frame')
    if (!newBike.type) fail('type', 'checkin.error.type')
  }
  if (!description.value.trim()) fail('description', 'checkin.error.description')
  return bad
}

async function focusField(key: string) {
  await nextTick()
  document.getElementById(fieldIds[key] || 'find-customer')?.focus()
}

async function submit() {
  if (busy.value) return
  Object.keys(errors).forEach((k) => delete errors[k])
  submitError.value = null
  const bad = validate()
  frameConflict.value = null
  if (creatingBike.value && !createdBike.value && newBike.frameNumber.trim() && !bad.includes('frameNumber')) {
    // Check before anything is created, so a taken frame number never leaves an orphan customer behind.
    const taken = allBikes.value.find((b) => b.frameNumber.toLowerCase() === newBike.frameNumber.trim().toLowerCase())
    if (taken) {
      errors.frameNumber = { key: 'checkin.error.frameUsed' }
      frameConflict.value = taken
      bad.push('frameNumber')
      bad.sort((a, b) => Object.keys(fieldIds).indexOf(a) - Object.keys(fieldIds).indexOf(b))
    }
  }
  if (duplicateCustomer.value && !confirmDuplicate.value) {
    errors.duplicate = { key: 'checkin.error.duplicate' }
    bad.push('duplicate')
  }
  if (openRepairs.value.length && !ackOpen.value) {
    errors.ack = { key: 'checkin.error.ack' }
    bad.push('ack')
  }
  if (bad.length) {
    const first = bad[0]
    const target = first === 'duplicate' ? 'confirm-duplicate' : first === 'ack' ? 'ack-open' : first === 'bike' ? 'new-bike-btn' : fieldIds[first]
    await nextTick()
    document.getElementById(target)?.focus()
    return
  }
  busy.value = true
  let step = ''
  try {
    step = 'customer'
    let customer = selectedCustomer.value
    if (newCustomerMode.value) {
      if (!createdCustomer.value) {
        createdCustomer.value = await api.createCustomer({
          name: newCustomer.name.trim(), phone: newCustomer.phone.trim(), email: newCustomer.email.trim(),
        })
        customers.value.push(createdCustomer.value)
      }
      customer = createdCustomer.value
    }
    step = 'bike'
    let bike = selectedBike.value
    if (!bike) {
      if (!createdBike.value) {
        createdBike.value = await api.createBike({
          customerId: customer!.id, brand: newBike.brand.trim(), model: newBike.model.trim(),
          frameNumber: newBike.frameNumber.trim(), type: newBike.type,
        })
        allBikes.value.push(createdBike.value)
      }
      bike = createdBike.value
    }
    step = 'repair'
    const repair = await api.createRepair({
      bikeId: bike.id, description: description.value.trim(), mechanicId: mechanicId.value || undefined, urgent: urgent.value,
    })
    result.value = { repair, customer: customer!, bike }
    await nextTick()
    document.getElementById('result-status')?.focus()
  } catch (e) {
    const err = e as api.ApiError
    if (err.status === 400 || err.status === 409) {
      const key = err.field
      if (step === 'bike' && key === 'frameNumber' && err.status === 409) {
        // The frame number was taken after the page loaded: undo a customer created for this check-in,
        // so it is not left behind without a bike or repair.
        await discardCreatedCustomer()
        errors.frameNumber = { key: 'checkin.error.frameUsed' }
        try {
          const found = await api.listAllBikes(newBike.frameNumber.trim())
          frameConflict.value = found.find((b) => b.frameNumber.toLowerCase() === newBike.frameNumber.trim().toLowerCase()) || null
        } catch { frameConflict.value = null }
        focusField('frameNumber')
      } else if (key && fieldIds[key]) {
        errors[key] = { text: err.message }
        focusField(key)
      } else {
        submitError.value = { text: err.message }
      }
    } else {
      submitError.value = err.status === 0 ? { key: 'checkin.error.unreachable' } : failure(err, 'checkin.error.submit')
    }
  } finally {
    busy.value = false
  }
}

function reset() {
  result.value = null
  selectedCustomer.value = null
  selectedBike.value = null
  newCustomerMode.value = false
  newBikeMode.value = false
  Object.assign(newCustomer, { name: '', phone: '', email: '' })
  Object.assign(newBike, { brand: '', model: '', frameNumber: '', type: '' })
  description.value = ''
  mechanicId.value = ''
  urgent.value = false
  search.value = ''
  confirmDuplicate.value = false
  frameConflict.value = null
  createdCustomer.value = null
  createdBike.value = null
  load()
}
</script>

<template>
  <h1>{{ t('checkin.title') }}</h1>
  <p v-if="loadError" role="alert">{{ msg(loadError) }} <button type="button" @click="load">{{ t('common.retry') }}</button></p>

  <section v-if="result" class="panel">
    <h2 id="result-status" role="status" tabindex="-1">{{ t('checkin.registered', { number: result.repair.number }) }}</h2>
    <p>{{ t('checkin.resultCustomer', { name: result.customer.name }) }}</p>
    <p>{{ t('checkin.resultBike', { bike: `${result.bike.brand} ${result.bike.model}`, frame: result.bike.frameNumber }) }}</p>
    <p>{{ t('repair.status') }} {{ statusLabel(result.repair.status) }}</p>
    <button type="button" @click="reset">{{ t('checkin.another') }}</button>
  </section>

  <form v-else novalidate @submit.prevent="submit" class="checkin">
    <fieldset>
      <legend>{{ t('checkin.customer') }}</legend>
      <template v-if="!newCustomerMode">
        <label for="find-customer">{{ t('checkin.find') }}</label>
        <input id="find-customer" v-model="search" type="search" autocomplete="off" />
        <p v-if="errors.customer" class="err" role="alert">{{ msg(errors.customer) }}</p>
        <ul v-if="matches.length" :aria-label="t('customers.matching')">
          <li v-for="c in matches" :key="c.id">
            <button type="button" @click="chooseCustomer(c)">{{ c.name }} · {{ c.phone }} · {{ c.email }}</button>
          </li>
        </ul>
        <p v-else-if="search.trim()">{{ t('checkin.noCustomer') }}</p>
        <p v-if="selectedCustomer" data-testid="selected-customer">{{ t('checkin.selectedCustomer') }} <strong>{{ selectedCustomer.name }}</strong></p>
      </template>
      <button type="button" @click="toggleNewCustomer">{{ newCustomerMode ? t('checkin.findExisting') : t('checkin.newCustomer') }}</button>
      <div v-if="newCustomerMode">
        <p><label for="cust-name">{{ t('repair.name') }}</label>
          <input id="cust-name" v-model="newCustomer.name" autocomplete="off" />
          <span v-if="errors.name" class="err" role="alert">{{ msg(errors.name) }}</span></p>
        <p><label for="cust-phone">{{ t('repair.phone') }}</label>
          <input id="cust-phone" v-model="newCustomer.phone" autocomplete="off" />
          <span v-if="errors.phone" class="err" role="alert">{{ msg(errors.phone) }}</span></p>
        <p><label for="cust-email">{{ t('checkin.emailOptional') }}</label>
          <input id="cust-email" v-model="newCustomer.email" autocomplete="off" />
          <span v-if="errors.email" class="err" role="alert">{{ msg(errors.email) }}</span></p>
        <div v-if="duplicateCustomer" role="alert" class="warn">
          <p>{{ t('checkin.duplicate') }}</p>
          <p>{{ duplicateCustomer.name }} · {{ duplicateCustomer.phone }} · {{ duplicateCustomer.email }}</p>
          <button type="button" @click="useExistingCustomer">{{ t('checkin.useExisting') }}</button>
          <label><input id="confirm-duplicate" type="checkbox" v-model="confirmDuplicate" /> {{ t('checkin.createAnyway') }}</label>
          <span v-if="errors.duplicate" class="err">{{ msg(errors.duplicate) }}</span>
        </div>
      </div>
    </fieldset>

    <fieldset v-if="selectedCustomer || newCustomerMode">
      <legend>{{ t('repair.bike') }}</legend>
      <template v-if="selectedCustomer && customerBikes.length">
        <ul :aria-label="t('checkin.customerBikes')">
          <li v-for="b in customerBikes" :key="b.id">
            <label><input type="radio" name="bike" :checked="selectedBike?.id === b.id" @change="chooseBike(b)" />
              {{ b.brand }} {{ b.model }} ({{ b.frameNumber }})</label>
          </li>
        </ul>
        <button id="new-bike-btn" type="button" @click="startNewBike">{{ t('checkin.newBike') }}</button>
        <p v-if="errors.bike" class="err" role="alert">{{ msg(errors.bike) }}</p>
      </template>
      <div v-if="creatingBike">
        <p><label for="bike-brand">{{ t('customers.col.brand') }}</label>
          <input id="bike-brand" v-model="newBike.brand" autocomplete="off" />
          <span v-if="errors.brand" class="err" role="alert">{{ msg(errors.brand) }}</span></p>
        <p><label for="bike-model">{{ t('customers.col.model') }}</label>
          <input id="bike-model" v-model="newBike.model" autocomplete="off" />
          <span v-if="errors.model" class="err" role="alert">{{ msg(errors.model) }}</span></p>
        <p><label for="bike-frame">{{ t('repair.frameNumber') }}</label>
          <input id="bike-frame" v-model="newBike.frameNumber" autocomplete="off" />
          <span v-if="errors.frameNumber" class="err" role="alert">{{ msg(errors.frameNumber) }}</span>
          <button v-if="frameConflict" type="button" @click="useConflictingBike">{{ t('checkin.useThisBike') }}</button></p>
        <p><label for="bike-type">{{ t('repair.type') }}</label>
          <select id="bike-type" v-model="newBike.type">
            <option value="">{{ t('checkin.selectType') }}</option>
            <option v-for="type in BIKE_TYPES" :key="type" :value="type">{{ bikeTypeLabel(type) }}</option>
          </select>
          <span v-if="errors.type" class="err" role="alert">{{ msg(errors.type) }}</span></p>
      </div>
      <p v-if="selectedBike" data-testid="selected-bike">{{ t('checkin.selectedBike') }} <strong>{{ selectedBike.brand }} {{ selectedBike.model }} ({{ selectedBike.frameNumber }})</strong></p>
    </fieldset>

    <fieldset>
      <legend>{{ t('checkin.repair') }}</legend>
      <p><label for="repair-description">{{ t('checkin.description') }}</label><br />
        <textarea id="repair-description" v-model="description" rows="3"></textarea>
        <span v-if="errors.description" class="err" role="alert">{{ msg(errors.description) }}</span></p>
      <p><label for="repair-mechanic">{{ t('checkin.mechanicOptional') }}</label>
        <select id="repair-mechanic" v-model="mechanicId">
          <option value="">{{ t('common.unassigned') }}</option>
          <option v-for="m in mechanics" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select></p>
      <p><label><input id="repair-urgent" type="checkbox" v-model="urgent" /> {{ t('urgent.checkIn') }}</label></p>
      <div v-if="openRepairs.length" role="alert" class="warn">
        <p>{{ t('checkin.openRepair', { numbers: openRepairs.map((r) => r.number).join(', ') }) }}</p>
        <label><input id="ack-open" type="checkbox" v-model="ackOpen" /> {{ t('checkin.again') }}</label>
        <span v-if="errors.ack" class="err">{{ msg(errors.ack) }}</span>
      </div>
    </fieldset>

    <p v-if="submitError" role="alert" class="err">{{ msg(submitError) }}
      <button type="button" @click="submit">{{ t('common.retry') }}</button></p>
    <button type="submit" :disabled="busy" :aria-busy="busy">{{ t('checkin.submit') }}</button>
  </form>
</template>

<style scoped>
fieldset { margin-bottom: 1rem; max-width: 40rem; }
label { margin-right: 0.5rem; }
.err { color: #b00020; margin-left: 0.5rem; }
.warn { background: #fff4d6; padding: 0.5rem; margin: 0.5rem 0; }
textarea { width: 100%; }
</style>
