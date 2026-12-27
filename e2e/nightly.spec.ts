import { expect, test, type Page } from '@playwright/test'
import {
  collectErrors, expectNoBrokenText, expectNoHorizontalScroll, parseNumber, readRows, trackRequests, useOwnVisitorIp,
  waitUntilLoaded, watchAddresses,
} from './support/app'
import { readHolding } from './support/chain'
import { expectPosition, expectTotals, isShown } from './support/expected'
import { reportFailure } from './support/findings'
import { testAddresses, testWallets } from './support/wallets'

// Live data through the real API routes. A failed test becomes an issue (scripts/agent/e2e-issues.sh), so a source
// that is down skips the test instead: protocol-watch already reports those.
const TIMEOUT = 90_000
/** Above this, a stablecoin APY is a unit mistake (percent read as a fraction) or a source gone wrong. */
const MAX_APY_PERCENT = 100

type Opportunity = Parameters<typeof expectPosition>[2][number]
let errors: string[]

/** Same origin as the page, so it also fills the server's cache for it. */
async function fetchOpportunities(page: Page, adapters: string[]): Promise<Map<string, Opportunity[]>> {
  const found = new Map<string, Opportunity[]>()
  for (const id of new Set(adapters)) {
    const response = await page.request.get(`/api/adapters/${id}`, { timeout: TIMEOUT })
    if (response.ok()) found.set(id, (await response.json()).opportunities)
  }
  return found
}

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  trackRequests(page)
  await useOwnVisitorIp(page)
})

test.afterEach(async ({ page }, testInfo) => {
  await reportFailure(page, testInfo)
})

for (const wallet of testWallets) {
  test(`Pro: ${wallet.label}, amounts match the chain`, async ({ page }) => {
    const opportunities = await fetchOpportunities(page, wallet.holds.map(h => h.adapter))
    const missing = wallet.holds.filter(h => !opportunities.has(h.adapter)).map(h => h.adapter)
    test.skip(missing.length > 0, `source down: ${missing.join(', ')}`)
    let onChain: Awaited<ReturnType<typeof read>> | undefined
    const read = () => Promise.all(wallet.holds.map(async holding =>
      ({ ...holding, account: wallet.address, amount: await readHolding(wallet.address, holding) })))
    try {
      onChain = await read()
    } catch (error) {
      test.skip(true, `RPC unavailable: ${(error as Error).name}`)
    }

    await watchAddresses(page, [wallet.address])
    await page.goto('/pro')
    await waitUntilLoaded(page, TIMEOUT)
    await expect(async () => {
      const rows = await readRows(page)
      // 1 %: treasuries move funds between the two reads, and stablecoins aren't exactly $1.
      onChain!.filter(isShown).forEach(position => expectPosition(rows, position, opportunities.get(position.adapter)!, 0.01))
      expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
    }).toPass({ timeout: 20_000 })
    await expectNoBrokenText(page)
    expect(errors, 'errors in the app').toEqual([])
  })
}

test('Pro with every test wallet: loads, fits the screen, plausible APYs', async ({ page }) => {
  await watchAddresses(page, testAddresses)
  await page.goto('/pro')
  await waitUntilLoaded(page, TIMEOUT)
  const rows = await readRows(page)
  const implausible = rows.filter(row => row.apy < 0 || row.apy > MAX_APY_PERCENT).map(row => row.text)
  expect(implausible, 'implausible APY').toEqual([])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Explore: loads, fits the screen, plausible APYs', async ({ page }) => {
  await page.goto('/explore')
  await waitUntilLoaded(page, TIMEOUT)
  const rows = await readRows(page)
  const implausible = rows.filter(row => !(row.apy >= 0 && row.apy <= MAX_APY_PERCENT)).map(row => row.text)
  expect(implausible, 'implausible APY').toEqual([])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Dashboard: loads for an address in the URL', async ({ page }) => {
  await page.goto(`/dashboard/${testAddresses[0]}`)
  await waitUntilLoaded(page, TIMEOUT)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})
