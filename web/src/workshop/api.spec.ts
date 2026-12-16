import { describe, it, expect, vi, afterEach } from 'vitest'
import { patchStatus } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('patchStatus If-Match', () => {
  it('sends the current ETag as If-Match', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (!init) return new Response('{}', { status: 200, headers: { ETag: '"v3"' } })
      return new Response('{"id":"r1"}', { status: 200 })
    })
    await patchStatus('r1', 'diagnosed')
    expect((calls[1].init!.headers as Record<string, string>)['If-Match']).toBe('"v3"')
  })
  it('omits If-Match when the API sends no ETag', async () => {
    const calls: { init?: RequestInit }[] = []
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => {
      calls.push({ init })
      return new Response('{"id":"r1"}', { status: 200 })
    })
    await patchStatus('r1', 'diagnosed')
    expect(calls[1].init!.headers).not.toHaveProperty('If-Match')
  })
})
