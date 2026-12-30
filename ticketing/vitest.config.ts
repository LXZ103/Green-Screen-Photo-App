import { defineConfig } from 'vitest/config'

export default defineConfig({
  // github's machines (CI) take up to eight times as long as a laptop, and slow is no fault
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/clock.ts'], testTimeout: process.env.CI ? 90_000 : 30_000, hookTimeout: process.env.CI ? 180_000 : 60_000, pool: 'forks' },
})
