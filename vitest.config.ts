import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Vitest is only the test runner: the app itself still runs in the browser through Next.js.
// RPC URLs come from .env / .env.local (Node's built-in loader; existing env vars win).
for (const file of ['.env.local', '.env']) {
  if (existsSync(file)) process.loadEnvFile(file)
}
// Tests never use the database of the app, whatever .env.local says (ADR 0022). Those that need one: TEST_DATABASE_URL.
process.env.DATABASE_URL = ''

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'e2e/**/*.live.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 60_000,
    reporters: ['default', './src/adapters/testing/adapterReporter.ts'],
  },
})
