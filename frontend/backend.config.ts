import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:8766'
export default defineConfig({
  testDir: 'e2e',
  testMatch: 'backend.spec.ts',
  timeout: 90_000,
  workers: 1,
  use: { baseURL, channel: process.env.SF_BROWSER ?? 'chrome', viewport: { width: 1440, height: 900 } },
  webServer: { command: 'python -m backend.server --temporary', cwd: '..', url: baseURL, timeout: 120_000 },
})
