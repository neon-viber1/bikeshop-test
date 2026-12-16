import { test as base, type APIRequestContext } from '@playwright/test'

// Changes of a repair (status, parts, labour) need an If-Match header with the ETag of the
// last read. This `request` fixture reads the current ETag and sends it, so the specs that
// are not about the precondition keep their meaning.
const CHANGES = /^(?:https?:\/\/[^/]+)?(\/api\/repairs\/[^/?]+)\/(?:status|parts|labour)(?:[/?]|$)/

function withIfMatch(request: APIRequestContext): APIRequestContext {
  const wrap = (method: 'post' | 'put' | 'patch' | 'delete') =>
    async (url: string, options: Record<string, unknown> = {}) => {
      const m = CHANGES.exec(url)
      if (m && !(options.headers as Record<string, string> | undefined)?.['If-Match']) {
        const etag = (await request.get(m[1])).headers()['etag']
        options = { ...options, headers: { ...(options.headers as object), 'If-Match': etag ?? '' } }
      }
      return request[method](url, options)
    }
  return new Proxy(request, {
    get(target, prop) {
      if (prop === 'post' || prop === 'put' || prop === 'patch' || prop === 'delete') return wrap(prop)
      const v = Reflect.get(target, prop)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}

export const test = base.extend({
  request: async ({ request }, use) => {
    await use(withIfMatch(request))
  },
})
export { expect } from '@playwright/test'
