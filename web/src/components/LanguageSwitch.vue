<script setup lang="ts">
import { LOCALES, locale, setLocale, t } from '../i18n'
</script>

<template>
  <div class="lang-switch" role="group" :aria-label="t('lang.switch')">
    <button
      v-for="l in LOCALES"
      :key="l"
      type="button"
      :lang="l"
      :aria-pressed="locale === l"
      :aria-label="t(`lang.name.${l}`)"
      :title="t(`lang.name.${l}`)"
      :data-testid="`lang-${l}`"
      @click="setLocale(l)"
    >{{ l.toUpperCase() }}</button>
  </div>
</template>

<style scoped>
.lang-switch { display: flex; gap: 0.25rem; }
.lang-switch button { font: inherit; padding: 0.15rem 0.5rem; min-width: 44px; min-height: 44px; border: 1px solid #fff; border-radius: 4px; background: transparent; color: #fff; cursor: pointer; }
.lang-switch button[aria-pressed='true'] { background: #fff; color: #1b2a41; font-weight: bold; }
.lang-switch button:focus-visible { outline: 3px solid #ffd166; outline-offset: 2px; }
</style>
