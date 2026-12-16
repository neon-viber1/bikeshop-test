import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const proxy = { '/api': 'http://localhost:3001' }

export default defineConfig({
  plugins: [vue()],
  server: { port: 5173, strictPort: true, proxy },
  preview: { port: 5173, strictPort: true, proxy },
  test: { environment: 'jsdom' },
})
