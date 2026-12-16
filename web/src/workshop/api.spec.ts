import { describe, it, expect, vi, afterEach } from 'vitest'
import { getRepairs, patchStatus, CONFLICT_MESSAGE } from './api'

afterEach(() => vi.unstubAllGlobals())

const repair = { id: 'r1', number: 'R-0001', bikeId: 'b1', description: '', status: 'received', mechanicId: '', updatedAt: '' }

describe('workshop api ETags', () => {
  it('sends the ETag from load time as If-Match, not a newer one', async () => {
    let tag = '"v1"'
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.startsWith('/api/repairs?')) return new Response(JSON.stringify([repair]))
      if (!init) return new Response(JSON.stringify(repair), { headers: { ETag: tag } })
      return new Response(JSON.stringify(repair), { headers: { ETag: '"v2"' } })
    })
    await getRepairs(['received'])
    tag = '"v-someone-else"'
    await patchStatus('r1', 'diagnosed')
    expect((calls.at(-1)!.init!.headers as Record<string, string>)['If-Match']).toBe('"v1"')
    await patchStatus('r1', 'in_repair') // reuses the tag from the previous answer
    expect((calls.at(-1)!.init!.headers as Record<string, string>)['If-Match']).toBe('"v2"')
    expect(calls.filter((c) => !c.init && c.url === '/api/repairs/r1')).toHaveLength(1)
  })

  it('reports a 412 as a conflict and carries the current repair', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ...repair, status: 'diagnosed' }), { status: 412 }))
    await expect(patchStatus('r9', 'diagnosed')).rejects.toMatchObject({ message: CONFLICT_MESSAGE, current: { status: 'diagnosed' } })
  })

  it('reports the API error text for 428 and other refusals', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'If-Match header is required' }), { status: 428 }))
    await expect(patchStatus('r8', 'diagnosed')).rejects.toThrow('If-Match header is required')
  })
})
