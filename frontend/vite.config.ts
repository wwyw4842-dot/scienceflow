import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // 真跑和填 key 要后端：SF_AGENT=codex python -m backend.agents.page。preview 不转，e2e 测的才是真的离线
  server: {
    host: '127.0.0.1', port: 5187, strictPort: true,
    // 后端断了，这边也要断，不然页面一直以为还连着
    proxy: { '/api/': { target: 'http://127.0.0.1:8766', changeOrigin: true, configure: (p) => p.on('proxyRes', (from, _, to) => from.on('close', () => to.end())) } },
  },
  preview: { host: '127.0.0.1', port: 5187, strictPort: true, proxy: {} },
  test: { include: ['tests/**/*.test.ts'] },
})
