import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // 填 key 要后端：python -m backend.agents.page
  server: { host: '127.0.0.1', port: 5187, strictPort: true, proxy: { '/api/key': { target: 'http://127.0.0.1:8766', changeOrigin: true } } },
  preview: { host: '127.0.0.1', port: 5187, strictPort: true, proxy: {} },
  test: { include: ['tests/**/*.test.ts'] },
})
