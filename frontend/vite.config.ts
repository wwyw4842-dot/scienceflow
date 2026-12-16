import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5187,
    strictPort: true,
    // 在线问答桥接走同源相对路径 /api，由开发代理转发到本机后端，前端源码里不写死地址
    proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true } },
  },
  preview: { host: '127.0.0.1', port: 5187, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
})
