import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  // specs share one seeded in-memory API (the customers spec counts the seeded bikes), so run them in order
  workers: 1,
  reporter: [['html', { outputFolder: 'playwright-report', open: 'never' }], ['list']],
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    // Specs that read the seeded data (customers, parts, ...) use the shared servers on 3001/5173.
    { name: 'chromium', testIgnore: /(checkin|workshop-day)\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    // The check-in specs create customers, bikes and repairs, so they get a separate server pair.
    {
      name: 'checkin',
      testMatch: /(checkin|workshop-day)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5174' },
    },
  ],
  webServer: [
    {
      command: 'cd api && go run .',
      url: 'http://localhost:3001/api/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run dev --workspace web',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'cd api && PORT=3002 go run .',
      url: 'http://localhost:3002/api/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'API_PORT=3002 WEB_PORT=5174 npm run dev --workspace web',
      url: 'http://localhost:5174',
      reuseExistingServer: !process.env.CI,
    },
  ],
})
