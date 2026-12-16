import { ref, watch } from 'vue'
import { en } from './messages/en'
import { nl } from './messages/nl'

export type Locale = 'nl' | 'en'
export type MessageKey = keyof typeof en
export type Params = Record<string, string | number>
/** A message that is shown in the active language: a catalogue key, or text that came from the server. */
export type Msg = { key: MessageKey; params?: Params } | { text: string }

export const LOCALES: readonly Locale[] = ['nl', 'en']
export const STORAGE_KEY = 'locale'

const catalogues: Record<Locale, Record<string, string>> = { en, nl }
const isLocale = (v: unknown): v is Locale => v === 'nl' || v === 'en'

/** Dutch for a browser language that starts with nl (nl, nl-NL, nl-BE); English for everything else. */
export function localeFromLanguage(language: string | null | undefined): Locale {
  return typeof language === 'string' && /^nl(?:$|[-_])/i.test(language.trim()) ? 'nl' : 'en'
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

/** The stored choice wins; on a first visit the browser language decides. */
export function detectLocale(language?: string | null, stored: string | null = readStored()): Locale {
  if (isLocale(stored)) return stored
  const lang = language !== undefined ? language : typeof navigator !== 'undefined' ? navigator.languages?.[0] ?? navigator.language : undefined
  return localeFromLanguage(lang)
}

export const locale = ref<Locale>(detectLocale())

/** BCP-47 tags used for numbers, money and dates. */
export const FORMAT_TAGS: Record<Locale, string> = { nl: 'nl-NL', en: 'en-GB' }

/** Replaces {name} placeholders. A missing key returns the key itself. */
export function translate(lang: Locale, key: string, params?: Params): string {
  const template = catalogues[lang][key]
  if (template === undefined) {
    console.warn(`[i18n] missing ${lang} text for "${key}"`)
    return key
  }
  return params ? template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m)) : template
}

/** Reads the active language, so a template that calls it updates when the language changes. */
export function t(key: MessageKey, params?: Params): string {
  return translate(locale.value, key, params)
}

export const msg = (m: Msg | null | undefined): string => (!m ? '' : 'text' in m ? m.text : t(m.key, m.params))

/** Server text is shown as returned; anything else the client made up is translated. */
export const failure = (e: unknown, key: MessageKey): Msg => (e instanceof Error && e.message ? { text: e.message } : { key })

export function applyLocale(l: Locale) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = l
  document.title = translate(l, 'app.title')
}

watch(locale, applyLocale, { immediate: true, flush: 'sync' })

/** Switches the language at once and remembers the choice. */
export function setLocale(l: Locale) {
  locale.value = l
  try {
    window.localStorage.setItem(STORAGE_KEY, l)
  } catch {
    /* storage unavailable: the choice lasts until the page is closed */
  }
}

const money = (l: Locale) => new Intl.NumberFormat(FORMAT_TAGS[l], { style: 'currency', currency: 'EUR' })

/** Whole cents as euros: nl "€ 1.234,50", en "€1,234.50". */
export const formatMoney = (cents: number): string => money(locale.value).format(cents / 100)
export const formatNumber = (n: number): string => new Intl.NumberFormat(FORMAT_TAGS[locale.value]).format(n)

/** A number with a fixed count of decimals: en "1.3", nl "1,3". */
export const formatDecimal = (n: number, digits = 1): string =>
  new Intl.NumberFormat(FORMAT_TAGS[locale.value], { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n)

/** A calendar day (YYYY-MM-DD) as day and short month: en "Mar 1"/"1 Mar", nl "1 mrt". */
export const formatDayMonth = (ymd: string): string => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Intl.DateTimeFormat(FORMAT_TAGS[locale.value], { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)))
}

const dateOptions: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' }
const timeOptions: Intl.DateTimeFormatOptions = { ...dateOptions, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }

export const formatDate = (iso: string | Date): string =>
  new Intl.DateTimeFormat(FORMAT_TAGS[locale.value], dateOptions).format(new Date(iso))
export const formatDateTime = (iso: string | Date): string =>
  new Intl.DateTimeFormat(FORMAT_TAGS[locale.value], timeOptions).format(new Date(iso))

const BIKE_TYPE_KEYS = ['city', 'road', 'mountain', 'cargo', 'electric']
/** A bike type such as "city" in the active language; an unknown type is shown as it is. */
export const bikeTypeLabel = (type: string): string => (BIKE_TYPE_KEYS.includes(type) ? t(`bikeType.${type}` as MessageKey) : type)
