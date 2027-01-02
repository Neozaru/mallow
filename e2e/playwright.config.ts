import { defineConfig, devices } from '@playwright/test'

/**
 * E2E tests (docs/agent/e2e.md). They run against the production build: `yarn build` first.
 * - smoke-*:  recorded data (e2e/fixtures/recorded.json), no network. Every PR.
 * - nightly-*: live data, through the real API routes. Nightly.
 * - replay:   replays what the exploring agent reported, to keep only what reproduces. Nightly.
 * - audit:    runs the test that proves a bug found by the code audit (scripts/agent/audit-prove.sh).
 * - shots-*:  before/after screenshots of agent PRs, on recorded data (scripts/agent/ui-shots.sh).
 *
 * E2E_BASE_URL: test a server that already runs. E2E_CHROMIUM: use this browser binary.
 */
const port = 3100
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${port}`
// A second server of the same build with the feature flags off. None with E2E_BASE_URL: its tests are skipped.
const featuresOffPort = 3102
export const featuresOffURL = process.env.E2E_BASE_URL ? undefined : `http://localhost:${featuresOffPort}`
// And a third one that has a database, so that the page saves the portfolio on the server (ADR 0024). Nothing listens
// there: the tests answer /api/portfolio themselves, or let the real route find the database down.
const databasePort = 3103
export const databaseURL = process.env.E2E_BASE_URL ? undefined : `http://localhost:${databasePort}`
export const DOWN_DATABASE = { DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', OPPORTUNITIES_REFRESH: 'off' }
const server = (serverPort: number, env: Record<string, string> = {}) => ({
  command: `yarn next start -p ${serverPort}`,
  cwd: '..',
  // TRUST_PROXY: see useOwnVisitorIp. No database and no CoinGecko key, whatever .env.local says, and no background
  // refresh (ADR 0022, 0026, 0027).
  env: { TRUST_PROXY: '1', DATABASE_URL: '', COINGECKO_API_KEY: '', OPPORTUNITIES_REFRESH: 'off', ...env },
  url: `http://localhost:${serverPort}/dashboard`,
  reuseExistingServer: !process.env.CI,
  timeout: 60_000,
})
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } }
const mobile = devices['Pixel 7']
// The screenshots of the base build, that shots.spec.ts compares the PR's with.
const shotsBefore = '../e2e-results/shots/before/{arg}{ext}'

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../e2e-results/output',
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  reporter: [['list'], ['html', { outputFolder: '../e2e-results/report', open: 'never' }]],
  use: {
    baseURL,
    locale: 'en-US',
    timezoneId: 'UTC',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.E2E_CHROMIUM || undefined },
  },
  projects: [
    { name: 'smoke-desktop', testMatch: 'smoke.spec.ts', timeout: 30_000, use: desktop },
    { name: 'smoke-mobile', testMatch: 'smoke.spec.ts', timeout: 30_000, use: mobile },
    // WebKit, as on an iPhone: the navigation only.
    {
      name: 'smoke-iphone', testMatch: 'smoke.spec.ts', grep: /The bottom bar of a phone/, timeout: 30_000,
      use: { ...devices['iPhone 14'], launchOptions: {} }, // not E2E_CHROMIUM's binary
    },
    // One retry: a check counts as failed only when it fails twice in a row. One worker: public APIs have rate limits.
    { name: 'nightly-desktop', testMatch: 'nightly.spec.ts', timeout: 180_000, retries: 1, workers: 1, use: desktop },
    { name: 'nightly-mobile', testMatch: 'nightly.spec.ts', timeout: 180_000, retries: 1, workers: 1, use: mobile },
    { name: 'replay', testMatch: 'replay.spec.ts', timeout: 900_000, use: desktop },
    { name: 'audit', testMatch: 'audit-proof.spec.ts', timeout: 45_000, use: desktop },
    { name: 'shots-desktop', testMatch: 'shots.spec.ts', timeout: 120_000, snapshotPathTemplate: shotsBefore, use: desktop },
    { name: 'shots-phone', testMatch: 'shots.spec.ts', timeout: 120_000, snapshotPathTemplate: shotsBefore, use: mobile },
  ],
  webServer: process.env.E2E_BASE_URL ? undefined : [
    server(port, { FEATURE_STOCKS: 'on' }), // whatever .env.local says
    server(featuresOffPort, { ...DOWN_DATABASE, FEATURE_STOCKS: 'off', FEATURE_REMOTE_SETTINGS: 'off' }),
    server(databasePort, { ...DOWN_DATABASE, FEATURE_STOCKS: 'on', FEATURE_REMOTE_SETTINGS: 'on' }),
  ],
})
