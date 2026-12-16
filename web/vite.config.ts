import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const apiPort = process.env.API_PORT || '3001'
const webPort = Number(process.env.WEB_PORT || 5173)
const proxy = { '/api': `http://localhost:${apiPort}` }

export default defineConfig({
  plugins: [vue()],
  server: { port: webPort, strictPort: true, proxy },
  preview: { port: webPort, strictPort: true, proxy },
  test: { environment: 'jsdom' },
})
