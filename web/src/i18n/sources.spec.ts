import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from './messages/en'
import { nl } from './messages/nl'

const root = join(__dirname, '..')

function files(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? files(p, ext) : p.endsWith(ext) ? [p] : []
  })
}

// Text that is not a word: symbols, arrows, separators and the language codes.
const symbolsOnly = /^[\s\d\p{P}\p{S}]*$/u

/** Visible text in a .vue template: text between tags outside {{ }}, and the usual text attributes. */
export function hardCodedText(source: string): string[] {
  const m = /<template>([\s\S]*)<\/template>\s*(?:<style|$)/.exec(source)
  if (!m) return []
  const template = m[1]
  const found: string[] = []
  const withoutMustache = template.replace(/\{\{[\s\S]*?\}\}/g, ' ')
  // a tag ends at the first > outside quotes, so `v-if="a > b"` does not leak into the text
  for (const part of withoutMustache.split(/<(?:"[^"]*"|'[^']*'|[^>"'])*>/)) {
    const text = part.trim()
    if (text && !symbolsOnly.test(text)) found.push(text)
  }
  for (const a of template.matchAll(/(?<![:@\w.-])(placeholder|title|aria-label|alt|aria-description)="([^"]*)"/g)) {
    if (a[2].trim() && !symbolsOnly.test(a[2])) found.push(`${a[1]}="${a[2]}"`)
  }
  return found
}

describe('no hard-coded text in the Vue components', () => {
  const vue = files(root, '.vue')

  it('finds the components', () => {
    expect(vue.length).toBeGreaterThanOrEqual(9)
  })

  it.each(vue.map((f) => [relative(root, f), f]))('%s has no plain text in its template', (_name, file) => {
    expect(hardCodedText(readFileSync(file, 'utf8'))).toEqual([])
  })

  it('catches plain text and plain attributes (the scan itself works)', () => {
    const bad = '<template><h1>Parts</h1><input placeholder="Search" :aria-label="t(\'x\')" /><p>{{ a }} left</p></template>'
    expect(hardCodedText(bad)).toEqual(['Parts', 'left', 'placeholder="Search"'])
    expect(hardCodedText('<template><p>{{ t(\'a\') }} → {{ b }}</p></template>')).toEqual([])
  })
})

describe('every key that the code uses exists', () => {
  const used = new Set<string>()
  for (const f of [...files(root, '.vue'), ...files(root, '.ts')].filter((f) => !f.endsWith('.spec.ts') && !f.includes('/messages/'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-z][\w.]*)'/g)) used.add(m[1])
    for (const m of readFileSync(f, 'utf8').matchAll(/\bkey: '([a-z][\w.]*)'/g)) used.add(m[1])
  }
  it('has keys in both catalogues', () => {
    expect(used.size).toBeGreaterThan(50)
    for (const k of used) {
      expect(k in en, `en ${k}`).toBe(true)
      expect(k in nl, `nl ${k}`).toBe(true)
    }
  })
})
