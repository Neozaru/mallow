import { expect, test } from '@playwright/test'
import {
  collectErrors, expectNoBrokenText, expectNoHorizontalScroll, parseNumber, readRows, waitUntilLoaded, watchAddresses,
} from './support/app'
import { expectPosition, expectTotals, isShown } from './support/expected'
import { recorded, useRecordedData } from './support/recorded'
import { layoutAddresses, testAddresses } from './support/wallets'

// Runs on every PR, on recorded data: a failure here is a change of the code, never of the market or an RPC.
const TIMEOUT = 15_000
const allOpportunities = Object.values(recorded.adapters).flatMap(a => a.opportunities) as Parameters<typeof expectPosition>[2]

let errors: string[]
let notRecorded: string[]

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  notRecorded = await useRecordedData(page)
})

test.afterEach(async ({}, testInfo) => {
  notRecorded.forEach(description => testInfo.annotations.push({ type: 'not recorded', description }))
  expect(errors, 'errors in the app').toEqual([])
})

test('Pro shows every position with the right amounts', async ({ page }) => {
  await watchAddresses(page, testAddresses)
  await page.goto('/pro')
  await waitUntilLoaded(page, TIMEOUT)
  // This page loads every adapter: say in the PR which ones this test doesn't cover yet.
  notRecorded.forEach(description => console.log(`::warning title=Smoke test::${description}`))
  await expect(async () => { // currency rates arrive after the positions
    const rows = await readRows(page)
    recorded.expected.filter(isShown).forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
    expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
  }).toPass({ timeout: TIMEOUT })
  await expectNoBrokenText(page)
  await expect(page.getByTestId('failed-sources')).toHaveCount(0)
})

// The Beefy API is read by the page itself, sDAI through our own route: each used to keep the page on "Loading...".
for (const source of [
  { name: 'Beefy', adapter: 'beefy', url: 'https://api.beefy.finance/**' },
  { name: 'sDAI', adapter: 'sdai-gnosis', url: '**/api/adapters/sdai-gnosis' },
]) {
  test(`Pro shows the other positions and warns when ${source.name} is down`, async ({ page }) => {
    await page.route(source.url, route => route.fulfill({ status: 502, json: { error: 'down' } }))
    await watchAddresses(page, layoutAddresses)
    await page.goto('/pro')
    await waitUntilLoaded(page, TIMEOUT)
    await expect(page.getByTestId('failed-sources')).toContainText(source.name)
    await expect(page.getByText('Partial total')).toBeVisible()
    await expect(async () => {
      const rows = await readRows(page)
      recorded.expected.filter(p => isShown(p) && p.adapter !== source.adapter && layoutAddresses.includes(p.account as typeof layoutAddresses[number]))
        .forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
    }).toPass({ timeout: TIMEOUT })
    await expectNoBrokenText(page)
    await expectNoHorizontalScroll(page)
  })
}

test('Pro warns when an exchange refuses the request', async ({ page }) => {
  await page.route('**/api/exchanges/binance/**', route => route.fulfill({ status: 401, json: {} }))
  await watchAddresses(page, [])
  await page.addInitScript(() => {
    const settings = JSON.parse(localStorage.getItem('settings')!)
    Object.assign(settings.apiKeys, { binanceApiKey: 'test', binanceApiSecret: 'test' })
    localStorage.setItem('settings', JSON.stringify(settings))
  })
  await page.goto('/pro')
  await expect(page.getByTestId('failed-sources')).toContainText('Binance', { timeout: TIMEOUT })
})

test('Pro: fits the screen, currency switch and spot toggle', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  await page.goto('/pro')
  await waitUntilLoaded(page, TIMEOUT)
  await expectNoHorizontalScroll(page)
  const total = page.getByTestId('total-balance')
  await expect(total).toHaveText(/^\$[\d,]+$/)
  const usd = parseNumber(await total.innerText())
  await total.click()
  await expect(total).toHaveText(/^€[\d,]+$/)
  expect(parseNumber(await total.innerText()) * recorded.rates.EUR / usd).toBeCloseTo(1, 2)
  await total.click()
  await expect(total).toHaveText(/^₿[\d,.]+$/)
  await total.click()
  await expect(total).toHaveText(/^\$[\d,]+$/)

  const before = await readRows(page)
  await page.getByText('Include spot positions').click()
  await expect(page.getByTestId('table-row')).toHaveCount(before.filter(row => !row.pool.startsWith('Spot ')).length)
})

test('Pro with nothing to track points to Settings', async ({ page }) => {
  await page.goto('/pro')
  await expect(page.getByText('Nothing tracked yet')).toBeVisible()
  await expectNoBrokenText(page)
})

test('Settings: an address added by hand shows up on Pro', async ({ page }) => {
  await page.goto('/settings')
  await page.getByLabel('On-chain accounts').fill(testAddresses[0])
  await page.getByRole('button', { name: 'Save Settings' }).click()
  await expect(page).toHaveURL(/\/pro$/)
  await waitUntilLoaded(page, TIMEOUT)
  await expect(page.getByText('Watching 1 addresses')).toBeVisible()
})

test('Dashboard shows the positions of the address in the URL', async ({ page }) => {
  await page.goto(`/dashboard/${testAddresses[0]}`)
  await waitUntilLoaded(page, TIMEOUT)
  const rows = await readRows(page)
  recorded.expected
    .filter(position => position.account === testAddresses[0] && isShown(position))
    .forEach(position => expectPosition(rows, position, allOpportunities, 0.01))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Dashboard without an address asks for one', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.getByText('Welcome to Mallow')).toBeVisible()
  await expect(page.getByText('Connect wallet')).toBeVisible()
})

test('Explore lists every protocol, sorts and filters', async ({ page }) => {
  await page.goto('/explore')
  await waitUntilLoaded(page, TIMEOUT)
  // sky-ssr only feeds other adapters: it isn't listed.
  const listed = Object.entries(recorded.adapters).filter(([id]) => id !== 'sky-ssr').flatMap(([, a]) => a.opportunities)
  await expect(page.getByTestId('table-row')).toHaveCount(listed.length)
  const rows = await readRows(page)
  expect(rows.map(row => row.apy)).toEqual([...rows.map(row => row.apy)].sort((a, b) => b - a))
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)

  await page.getByRole('textbox').fill('morpho')
  const morpho = listed.filter(o => `${o.platform} ${o.poolName}`.toLowerCase().includes('morpho')).length
  await expect(page.getByTestId('table-row')).toHaveCount(morpho)
})

test('Swap page opens', async ({ page }) => {
  await page.goto('/swap')
  await expect(page.locator('body')).toContainText(/Zap|Connect/i)
  await expectNoBrokenText(page)
})

// The pages above never reach the server's own API routes: check that they start and refuse bad input.
test('API routes answer', async ({ request }) => {
  expect((await request.get('/api/adapters/unknown')).status()).toBe(404)
  expect((await request.post('/api/balances', { data: { accounts: ['nope'], tokens: [] } })).status()).toBe(400)
})
