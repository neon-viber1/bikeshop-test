<script setup lang="ts">
import { onMounted } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import GlobalSearch from './components/GlobalSearch.vue'
import { lowStockCount, refreshLowCount } from './partsStore'

const route = useRoute()
onMounted(refreshLowCount)
</script>

<template>
  <nav v-if="!route.meta.public" aria-label="Main" class="navbar">
    <RouterLink to="/" class="brand">Spoke &amp; Chain</RouterLink>
    <RouterLink to="/my-day">My day</RouterLink>
    <RouterLink to="/customers">Customers</RouterLink>
    <RouterLink to="/workshop">Workshop</RouterLink>
    <RouterLink to="/planning">Planning</RouterLink>
    <RouterLink to="/reports">Reports</RouterLink>
    <RouterLink to="/parts">
      Parts
      <span v-if="lowStockCount > 0" class="badge" data-testid="low-stock-badge">{{ lowStockCount }}<span class="sr-only"> parts low on stock</span></span>
    </RouterLink>
    <GlobalSearch />
  </nav>
  <main>
    <RouterView />
  </main>
</template>

<style>
body { margin: 0; font-family: system-ui, sans-serif; }
.navbar { display: flex; align-items: center; gap: 1rem; padding: 0.75rem 1.5rem; background: #1b2a41; }
.navbar a { color: #fff; text-decoration: none; }
.navbar a.router-link-exact-active { text-decoration: underline; }
.navbar .brand { font-weight: bold; margin-right: auto; }
.badge { background: #ffd166; color: #1b2a41; border-radius: 999px; padding: 0 0.5rem; font-weight: bold; font-size: 0.85rem; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
main { padding: 1.5rem; }
@media (max-width: 600px) {
  body { font-size: 1rem; }
  .navbar { flex-wrap: wrap; gap: 0 0.25rem; padding: 0.5rem 0.75rem; }
  .navbar a { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 44px; padding: 0 0.5rem; box-sizing: border-box; }
  .navbar .brand { margin-right: 0; flex-basis: 100%; justify-content: flex-start; }
  .navbar .global-search { flex-basis: 100%; padding-bottom: 0.5rem; }
  .navbar .global-search input { width: 100%; box-sizing: border-box; font-size: 1rem; min-height: 44px; }
  main { padding: 1rem 0.75rem; }
}
</style>
