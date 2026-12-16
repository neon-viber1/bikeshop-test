import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory } from 'vue-router'
import App from './App.vue'
import { makeRouter } from './router'

async function mountAt(path: string) {
  const router = makeRouter(createMemoryHistory())
  router.push(path)
  await router.isReady()
  return mount(App, { global: { plugins: [router] } })
}

describe('App', () => {
  it('shows the heading and nav links on the home page', async () => {
    const w = await mountAt('/')
    expect(w.get('h1').text()).toBe('Spoke & Chain Workshop')
    const links = w.get('nav').findAll('a')
    const byText = Object.fromEntries(links.map((a) => [a.text(), a.attributes('href')]))
    expect(byText['Customers']).toBe('/customers')
    expect(byText['Workshop']).toBe('/workshop')
    expect(byText['Parts']).toBe('/parts')
  })

  it('shows the global search box on every page', async () => {
    for (const path of ['/', '/customers', '/workshop', '/parts', '/repairs/r1']) {
      const w = await mountAt(path)
      expect(w.find('nav input[aria-label="Search everything"]').exists()).toBe(true)
    }
  })

  it('renders the Parts placeholder at /parts', async () => {
    const w = await mountAt('/parts')
    expect(w.get('h1').text()).toBe('Parts')
  })
})
