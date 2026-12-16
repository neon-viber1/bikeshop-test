<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import GlobalSearch from './components/GlobalSearch.vue'
</script>

<template>
  <nav aria-label="Main" class="navbar">
    <RouterLink to="/" class="brand">Spoke &amp; Chain</RouterLink>
    <RouterLink to="/customers">Customers</RouterLink>
    <RouterLink to="/workshop">Workshop</RouterLink>
    <RouterLink to="/parts">Parts</RouterLink>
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
main { padding: 1.5rem; }
</style>
