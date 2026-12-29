import { errors as playwrightErrors, expect, test, type Page } from '@playwright/test'
import type { BalanceEntry } from '@/pages/api/balances'
import {
  collectDownSources, collectErrors, collectFailedBalances, expectNoBrokenText, expectNoHorizontalScroll, getHangingSources,
  parseNumber, readRows, trackRequests, useOwnVisitorIp, waitUntilLoaded, watchAddresses,
} from './support/app'
import { readHolding } from './support/chain'
import { expectPosition, expectTotals, isShown } from './support/expected'
import { reportFailure } from './support/findings'
import { readSolanaHolding } from './support/solana'
import { layoutAddresses, solanaWallets, testAddresses, testWallets } from './support/wallets'

// Live data through the real API routes. A failed test becomes an issue (scripts/agent/e2e-issues.sh), so a source
// that is down (error or no answer), or a balance the server could not read, skips the test instead: protocol-watch
// already reports the sources.
const TIMEOUT = 90_000
/** Above this, a stablecoin APY is a unit mistake (percent read as a fraction) or a source gone wrong. */
const MAX_APY_PERCENT = 100

type Opportunity = Parameters<typeof expectPosition>[2][number]
let errors: string[]
let downSources: string[]
let failedBalances: BalanceEntry[]

type Source = { opportunities: Opportunity[]; partialFailures: { chainId?: number }[] }

/**
 * Same origin as the page, so it also fills the server's cache for it. A source that fails or never answers is left
 * out. All at once: two that hang, one after the other, would use up the time of the test.
 */
async function fetchOpportunities(page: Page, adapters: string[]): Promise<Map<string, Source>> {
  const found = new Map<string, Source>()
  await Promise.all([...new Set(adapters)].map(async id => {
    try {
      const response = await page.request.get(`/api/adapters/${id}`, { timeout: TIMEOUT })
      if (response.ok()) found.set(id, await response.json())
    } catch (error) {
      if (!(error instanceof playwrightErrors.TimeoutError)) throw error
    }
  }))
  return found
}

/**
 * Chains where the server could not read a position of a test wallet. Only the held tokens count: one token that
 * always fails elsewhere on a chain must not skip the checks every night.
 */
function unreadChains(): number[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const unread = failedBalances.filter(entry => testWallets.some(wallet => same(wallet.address, entry.accountAddress) &&
    wallet.holds.some(h => h.chainId === entry.chainId && same(h.token, entry.tokenAddress))))
  return [...new Set(unread.map(entry => entry.chainId))]
}

function skipIfBalancesUnread() {
  const chains = unreadChains()
  test.skip(chains.length > 0, `RPC unavailable: balances not read on chain ${chains.join(', ')}`)
}

/** Some sources that are down keep the page on "Loading...": that is no reason to report every wallet as wrong. */
async function waitUntilLoadedOrSkip(page: Page) {
  try {
    await waitUntilLoaded(page, TIMEOUT)
  } catch (error) {
    const down = [...new Set([...downSources, ...getHangingSources(page)])]
    test.skip(down.length > 0, `source down: ${down.join(', ')}`)
    skipIfBalancesUnread() // a wallet whose only chain failed has no row at all
    throw error
  }
}

test.beforeEach(async ({ page }) => {
  errors = collectErrors(page)
  downSources = collectDownSources(page)
  failedBalances = collectFailedBalances(page)
  trackRequests(page)
  await useOwnVisitorIp(page)
})

test.afterEach(async ({ page }, testInfo) => {
  await reportFailure(page, testInfo)
})

for (const wallet of testWallets) {
  test(`Portfolio: ${wallet.label}, amounts match the chain`, async ({ page }) => {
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
    await page.goto('/dashboard')
    await waitUntilLoadedOrSkip(page)
    // The page reads Beefy's API itself too: that one is named by its host.
    const down = wallet.holds.map(h => h.adapter as string)
      .filter(id => downSources.includes(id) || (id === 'beefy' && downSources.includes('api.beefy.finance')))
    test.skip(down.length > 0, `source down: ${down.join(', ')}`)
    try {
      await expect(async () => {
        const rows = await readRows(page)
        // 1 %: treasuries move funds between the two reads, and stablecoins aren't exactly $1.
        onChain!.filter(isShown).forEach(position => expectPosition(rows, position, sources.get(position.adapter)!.opportunities, 0.01))
        expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
      }).toPass({ timeout: 20_000 })
    } catch (error) {
      skipIfBalancesUnread()
      throw error
    }
    await expectNoBrokenText(page)
    expect(errors, 'errors in the app').toEqual([])
  })
}

for (const wallet of solanaWallets) {
  test(`Portfolio: ${wallet.label} (Solana), amounts match the chain`, async ({ page }) => {
    let onChain: { symbol: string; amount: number }[] = []
    try {
      onChain = await Promise.all(wallet.holds.map(async ({ symbol, mint }) =>
        ({ symbol, amount: await readSolanaHolding(wallet.address, mint) })))
    } catch (error) {
      test.skip(true, `RPC unavailable: ${(error as Error).message}`)
    }
    await watchAddresses(page, [wallet.address])
    await page.goto('/dashboard')
    await waitUntilLoadedOrSkip(page)
    const unread = await page.getByTestId('failed-sources').filter({ hasText: 'Solana balances' }).count()
    test.skip(unread > 0, 'RPC unavailable: Solana balances not read')
    await expect(async () => {
      const rows = await readRows(page)
      onChain.filter(({ amount }) => amount >= 2).forEach(({ symbol, amount }) => {
        const row = rows.find(r => r.pool === `Spot ${symbol}` && r.images.includes('Solana'))
        expect(row, `no Solana ${symbol} row`).toBeDefined()
        expect(Math.abs(row!.tokens - amount)).toBeLessThanOrEqual(1 + amount * 0.01)
      })
      expectTotals(rows, parseNumber(await page.getByTestId('total-balance').innerText()), parseNumber(await page.getByTestId('total-apy').innerText()))
    }).toPass({ timeout: 20_000 })
    await expectNoBrokenText(page)
    expect(errors, 'errors in the app').toEqual([])
  })
}

test('Portfolio with several wallets: loads, fits the screen, plausible APYs', async ({ page }) => {
  await watchAddresses(page, layoutAddresses)
  await page.goto('/dashboard')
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
