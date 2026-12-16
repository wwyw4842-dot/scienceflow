import { defineConfig } from '@playwright/test'

// 用本机已装的 Chrome，不另外下载浏览器
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5188', channel: process.env.SF_BROWSER ?? 'chrome', viewport: { width: 1440, height: 900 }, trace: 'off' },
  projects: [
    { name: 'story', testMatch: 'story.spec.ts' },
    { name: 'screens', testMatch: 'screens.spec.ts', use: { deviceScaleFactor: 2 } },
  ],
  webServer: { command: 'npm run build && npx vite preview --port 5188', url: 'http://127.0.0.1:5188', reuseExistingServer: false },
})
