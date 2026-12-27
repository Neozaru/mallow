import { expect, test, type Page } from '@playwright/test'
import {
  collectDownSources, collectErrors, expectNoBrokenText, expectNoHorizontalScroll, parseNumber, readRows, trackRequests,
  useOwnVisitorIp, waitUntilLoaded, watchAddresses,
} from './support/app'
import { readHolding } from './support/chain'
import { expectPosition, expectTotals, isShown } from './support/expected'
import { reportFailure } from './support/findings'
import { layoutAddresses, testAddresses, testWallets } from './support/wallets'

// Live data through the real API routes. A failed test becomes an issue (scripts/agent/e2e-issues.sh), so a source
// that is down skips the test instead: protocol-watch already reports those.
const TIMEOUT = 90_000
/** Above this, a stablecoin APY is a unit mistake (percent read as a fraction) or a source gone wrong. */
const MAX_APY_PERCENT = 100

type Opportunity = Parameters<typeof expectPosition>[2][number]
let errors: string[]
let downSources: string[]

type Source = { opportunities: Opportunity[]; partialFailures: { chainId?: number }[] }

/** Same origin as the page, so it also fills the server's cache for it. */
async function fetchOpportunities(page: Page, adapters: string[]): Promise<Map<string, Source>> {
  const found = new Map<string, Source>()
  for (const id of new Set(adapters)) {
    const response = await page.request.get(`/api/adapters/${id}`, { timeout: TIMEOUT })
    if (response.ok()) found.set(id, await response.json())
  }
  return found
}

/** Some sources that are down keep the page on "Loading...": that is no reason to report every wallet as wrong. */
async function waitUntilLoadedOrSkip(page: Page) {
  try {
    await waitUntilLoaded(page, TIMEOUT)
  } catch (error) {
    test.skip(downSources.length > 0, `source down: ${downSources.join(', ')}`)
    throw error
  }
}

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  downSources = collectDownSources(page)
  trackRequests(page)
  await useOwnVisitorIp(page)
})

test.afterEach(async ({ page }, testInfo) => {
  await reportFailure(page, testInfo)
})

for (const wallet of testWallets) {
  test(`Pro: ${wallet.label}, amounts match the chain`, async ({ page }) => {
    const sources = await fetchOpportunities(page, wallet.holds.map(h => h.adapter))
    // Also when only the chain of the position failed.
    const missing = wallet.holds.filter(({ adapter, chainId }) =>
      sources.get(adapter)?.partialFailures.some(f => (f.chainId ?? chainId) === chainId) ?? true).map(h => h.adapter)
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
    await waitUntilLoadedOrSkip(page)
    // The page reads Beefy's API itself too: that one is named by its host.
    const down = wallet.holds.map(h => h.adapter as string)
      .filter(id => downSources.includes(id) || (id === 'beefy' && downSources.includes('api.beefy.finance')))
    test.skip(down.length > 0, `source down: ${down.join(', ')}`)
    await expect(async () => {
      const rows = await readRows(page)
      // 1 %: treasuries move funds between the two reads, and stablecoins aren't exactly $1.
      onChain!.filter(isShown).forEach(position => expectPosition(rows, position, sources.get(position.adapter)!.opportunities, 0.01))
      expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
    }).toPass({ timeout: 20_000 })
    await expectNoBrokenText(page)
    expect(errors, 'errors in the app').toEqual([])
  })
}

test('Pro with several wallets: loads, fits the screen, plausible APYs', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  await page.goto('/pro')
  await waitUntilLoadedOrSkip(page)
  const rows = await readRows(page)
  const implausible = rows.filter(row => row.apy < 0 || row.apy > MAX_APY_PERCENT).map(row => row.text)
  expect(implausible, 'implausible APY').toEqual([])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Explore: loads, fits the screen, plausible APYs', async ({ page }) => {
  await page.goto('/explore')
  await waitUntilLoadedOrSkip(page)
  const rows = await readRows(page)
  const implausible = rows.filter(row => !(row.apy >= 0 && row.apy <= MAX_APY_PERCENT)).map(row => row.text)
  expect(implausible, 'implausible APY').toEqual([])
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})

test('Dashboard: loads for an address in the URL', async ({ page }) => {
  await page.goto(`/dashboard/${testAddresses[0]}`)
  await waitUntilLoadedOrSkip(page)
  await expectNoBrokenText(page)
  await expectNoHorizontalScroll(page)
})
