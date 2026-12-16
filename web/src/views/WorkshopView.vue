<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { listRepairs, type Repair } from '../api'
import { statusLabel } from '../repairStatus'

const repairs = ref<Repair[]>([])
const error = ref('')
onMounted(async () => {
  try { repairs.value = await listRepairs() } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load repairs'
  }
})
</script>

<template>
  <h1>Workshop</h1>
  <p><RouterLink to="/workshop/check-in">Check in a bike</RouterLink></p>
  <p v-if="error" role="alert">{{ error }}</p>
  <ul v-else aria-label="Repairs">
    <li v-for="r in repairs" :key="r.id">
      <RouterLink :to="`/repairs/${r.id}`">{{ r.number }}</RouterLink>
      – {{ r.description }} ({{ statusLabel(r.status) }})
    </li>
  </ul>
</template>
