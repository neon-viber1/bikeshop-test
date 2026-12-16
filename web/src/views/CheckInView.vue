<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import * as api from '../api/checkin'

const BIKE_TYPES = ['city', 'road', 'mountain', 'cargo', 'electric']

const customers = ref<api.Customer[]>([])
const allBikes = ref<api.Bike[]>([])
const mechanics = ref<api.Mechanic[]>([])
const loadError = ref('')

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

const errors = reactive<Record<string, string>>({})
const busy = ref(false)
const submitError = ref('')
const result = ref<{ repair: api.Repair; customer: api.Customer; bike: api.Bike } | null>(null)
// ids created by an earlier attempt, so a retry never creates them twice
const createdCustomer = ref<api.Customer | null>(null)
const createdBike = ref<api.Bike | null>(null)

async function load() {
  loadError.value = ''
  try {
    ;[customers.value, allBikes.value, mechanics.value] = await Promise.all([
      api.listCustomers(), api.listAllBikes(), api.listMechanics(),
    ])
  } catch (e) {
    loadError.value = (e as Error).message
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
    submitError.value = 'Could not find the owner of this bike. Reload the page and try again.'
    return
  }
  if (!(await discardCreatedCustomer())) {
    submitError.value = 'Could not remove the customer that was just created. Try again.'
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
  const fail = (k: string, m: string) => { errors[k] = m; bad.push(k) }
  if (!newCustomerMode.value && !selectedCustomer.value) fail('customer', 'Select a customer or add a new one')
  if (newCustomerMode.value) {
    if (!newCustomer.name.trim()) fail('name', 'Name is required')
    if (!newCustomer.phone.trim()) fail('phone', 'Phone is required')
    if (newCustomer.email.trim() && !validEmail(newCustomer.email.trim())) fail('email', 'Email is not a valid address')
  }
  if (selectedCustomer.value && !selectedBike.value && !bikeFormVisible.value) fail('bike', 'Select a bike or add a new one')
  if (creatingBike.value) {
    if (!newBike.brand.trim()) fail('brand', 'Brand is required')
    if (!newBike.model.trim()) fail('model', 'Model is required')
    if (!newBike.frameNumber.trim()) fail('frameNumber', 'Frame number is required')
    if (!newBike.type) fail('type', 'Type is required')
  }
  if (!description.value.trim()) fail('description', 'Description is required')
  return bad
}

async function focusField(key: string) {
  await nextTick()
  document.getElementById(fieldIds[key] || 'find-customer')?.focus()
}

async function submit() {
  if (busy.value) return
  Object.keys(errors).forEach((k) => delete errors[k])
  submitError.value = ''
  const bad = validate()
  frameConflict.value = null
  if (creatingBike.value && !createdBike.value && newBike.frameNumber.trim() && !bad.includes('frameNumber')) {
    // Check before anything is created, so a taken frame number never leaves an orphan customer behind.
    const taken = allBikes.value.find((b) => b.frameNumber.toLowerCase() === newBike.frameNumber.trim().toLowerCase())
    if (taken) {
      errors.frameNumber = 'Frame number already in use'
      frameConflict.value = taken
      bad.push('frameNumber')
      bad.sort((a, b) => Object.keys(fieldIds).indexOf(a) - Object.keys(fieldIds).indexOf(b))
    }
  }
  if (duplicateCustomer.value && !confirmDuplicate.value) {
    errors.duplicate = 'Confirm that you want to create the customer anyway, or use the existing customer'
    bad.push('duplicate')
  }
  if (openRepairs.value.length && !ackOpen.value) {
    errors.ack = 'Tick the box to check in this bike again'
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
        errors.frameNumber = 'Frame number already in use'
        try {
          const found = await api.listAllBikes(newBike.frameNumber.trim())
          frameConflict.value = found.find((b) => b.frameNumber.toLowerCase() === newBike.frameNumber.trim().toLowerCase()) || null
        } catch { frameConflict.value = null }
        focusField('frameNumber')
      } else if (key && fieldIds[key]) {
        errors[key] = err.message
        focusField(key)
      } else {
        submitError.value = err.message
      }
    } else {
      submitError.value = err.message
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
  <h1>Check in a bike</h1>
  <p v-if="loadError" role="alert">{{ loadError }} <button type="button" @click="load">Retry</button></p>

  <section v-if="result" class="panel">
    <h2 id="result-status" role="status" tabindex="-1">Repair {{ result.repair.number }} registered</h2>
    <p>Customer: {{ result.customer.name }}</p>
    <p>Bike: {{ result.bike.brand }} {{ result.bike.model }} ({{ result.bike.frameNumber }})</p>
    <p>Status: {{ result.repair.status }}</p>
    <button type="button" @click="reset">Check in another bike</button>
  </section>

  <form v-else novalidate @submit.prevent="submit" class="checkin">
    <fieldset>
      <legend>Customer</legend>
      <template v-if="!newCustomerMode">
        <label for="find-customer">Find customer</label>
        <input id="find-customer" v-model="search" type="search" autocomplete="off" />
        <p v-if="errors.customer" class="err" role="alert">{{ errors.customer }}</p>
        <ul v-if="matches.length" aria-label="Matching customers">
          <li v-for="c in matches" :key="c.id">
            <button type="button" @click="chooseCustomer(c)">{{ c.name }} · {{ c.phone }} · {{ c.email }}</button>
          </li>
        </ul>
        <p v-else-if="search.trim()">No customer found</p>
        <p v-if="selectedCustomer" data-testid="selected-customer">Selected customer: <strong>{{ selectedCustomer.name }}</strong></p>
      </template>
      <button type="button" @click="toggleNewCustomer">{{ newCustomerMode ? 'Find existing customer' : 'New customer' }}</button>
      <div v-if="newCustomerMode">
        <p><label for="cust-name">Name</label>
          <input id="cust-name" v-model="newCustomer.name" autocomplete="off" />
          <span v-if="errors.name" class="err" role="alert">{{ errors.name }}</span></p>
        <p><label for="cust-phone">Phone</label>
          <input id="cust-phone" v-model="newCustomer.phone" autocomplete="off" />
          <span v-if="errors.phone" class="err" role="alert">{{ errors.phone }}</span></p>
        <p><label for="cust-email">Email (optional)</label>
          <input id="cust-email" v-model="newCustomer.email" autocomplete="off" />
          <span v-if="errors.email" class="err" role="alert">{{ errors.email }}</span></p>
        <div v-if="duplicateCustomer" role="alert" class="warn">
          <p>A customer with this phone or email already exists</p>
          <p>{{ duplicateCustomer.name }} · {{ duplicateCustomer.phone }} · {{ duplicateCustomer.email }}</p>
          <button type="button" @click="useExistingCustomer">Use existing customer</button>
          <label><input id="confirm-duplicate" type="checkbox" v-model="confirmDuplicate" /> Create anyway</label>
          <span v-if="errors.duplicate" class="err">{{ errors.duplicate }}</span>
        </div>
      </div>
    </fieldset>

    <fieldset v-if="selectedCustomer || newCustomerMode">
      <legend>Bike</legend>
      <template v-if="selectedCustomer && customerBikes.length">
        <ul aria-label="Customer bikes">
          <li v-for="b in customerBikes" :key="b.id">
            <label><input type="radio" name="bike" :checked="selectedBike?.id === b.id" @change="chooseBike(b)" />
              {{ b.brand }} {{ b.model }} ({{ b.frameNumber }})</label>
          </li>
        </ul>
        <button id="new-bike-btn" type="button" @click="startNewBike">New bike</button>
        <p v-if="errors.bike" class="err" role="alert">{{ errors.bike }}</p>
      </template>
      <div v-if="creatingBike">
        <p><label for="bike-brand">Brand</label>
          <input id="bike-brand" v-model="newBike.brand" autocomplete="off" />
          <span v-if="errors.brand" class="err" role="alert">{{ errors.brand }}</span></p>
        <p><label for="bike-model">Model</label>
          <input id="bike-model" v-model="newBike.model" autocomplete="off" />
          <span v-if="errors.model" class="err" role="alert">{{ errors.model }}</span></p>
        <p><label for="bike-frame">Frame number</label>
          <input id="bike-frame" v-model="newBike.frameNumber" autocomplete="off" />
          <span v-if="errors.frameNumber" class="err" role="alert">{{ errors.frameNumber }}</span>
          <button v-if="frameConflict" type="button" @click="useConflictingBike">Use this bike</button></p>
        <p><label for="bike-type">Type</label>
          <select id="bike-type" v-model="newBike.type">
            <option value="">Select a type</option>
            <option v-for="t in BIKE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
          <span v-if="errors.type" class="err" role="alert">{{ errors.type }}</span></p>
      </div>
      <p v-if="selectedBike" data-testid="selected-bike">Selected bike: <strong>{{ selectedBike.brand }} {{ selectedBike.model }} ({{ selectedBike.frameNumber }})</strong></p>
    </fieldset>

    <fieldset>
      <legend>Repair</legend>
      <p><label for="repair-description">Description</label><br />
        <textarea id="repair-description" v-model="description" rows="3"></textarea>
        <span v-if="errors.description" class="err" role="alert">{{ errors.description }}</span></p>
      <p><label for="repair-mechanic">Mechanic (optional)</label>
        <select id="repair-mechanic" v-model="mechanicId">
          <option value="">Unassigned</option>
          <option v-for="m in mechanics" :key="m.id" :value="m.id">{{ m.name }}</option>
        </select></p>
      <p><label><input id="repair-urgent" type="checkbox" v-model="urgent" /> Urgent</label></p>
      <div v-if="openRepairs.length" role="alert" class="warn">
        <p>This bike already has an open repair ({{ openRepairs.map((r) => r.number).join(', ') }})</p>
        <label><input id="ack-open" type="checkbox" v-model="ackOpen" /> Check in again anyway</label>
        <span v-if="errors.ack" class="err">{{ errors.ack }}</span>
      </div>
    </fieldset>

    <p v-if="submitError" role="alert" class="err">{{ submitError }}
      <button type="button" @click="submit">Retry</button></p>
    <button type="submit" :disabled="busy" :aria-busy="busy">Check in</button>
  </form>
</template>

<style scoped>
fieldset { margin-bottom: 1rem; max-width: 40rem; }
label { margin-right: 0.5rem; }
.err { color: #b00020; margin-left: 0.5rem; }
.warn { background: #fff4d6; padding: 0.5rem; margin: 0.5rem 0; }
textarea { width: 100%; }
</style>
