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
    <RouterLink to="/customers">Customers</RouterLink>
    <RouterLink to="/workshop">Workshop</RouterLink>
    <RouterLink to="/planning">Planning</RouterLink>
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
</style>
