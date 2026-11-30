/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // テストは UTC で動かす（開発者の PC が日本時間でも、画面が日本時間に固定して表示していることを確かめられるように）
    env: { TZ: 'UTC' },
  },
})
