import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { isEmptyPortfolio, type Portfolio } from '@/lib/portfolio'
import { stockKey, type ListedStock, type StockPrice, type StocksResponse, type StockToken } from '@/lib/stocks'

/** Real answers of the API routes, saved by `yarn e2e:record`. */
export type Recorded = {
  recordedAt: string;
  /** GET /api/adapters/<id>, in its wire format. */
  adapters: Record<string, { fetchedAt: number; opportunities: Record<string, unknown>[]; partialFailures: unknown[] }>;
  /** `<chainId>:<token>:<account>` (lowercase) → raw balance. Zero balances are left out. */
  balances: Record<string, string>;
  /** `<vault>:<shares>` (lowercase) → raw assets, for /api/sexydai-assets. */
  sexyDaiAssets: Record<string, string>;
  solana: {
    /** `<mint>:<account>` (case-sensitive) → token balance, for /api/solana/balances. Zero balances are left out. */
    balances: Record<string, { balance: string; decimals: number; uiAmount: number }>;
    /** Read by plain JSON-RPC when recording, as `expected`. */
    expected: { account: string; symbol: string; mint: string; amount: number }[];
  };
  /** POST /api/stocks for the stock test wallets together. */
  stocks: {
    accounts: string[];
    answer: StocksResponse;
    /** The logo of each recorded stock: its URL → the PNG in base64. */
    logos: Record<string, string>;
  };
  /**
   * Explore's Stocks tab: GET /api/stocks/list cut to its first rows, and what POST /api/stocks/prices says of them,
   * by `chainId:address`.
   */
  stockCatalog: { stocks: ListedStock[]; prices: Record<string, StockPrice>; volumes: Record<string, number> };
  /** POST /api/positions/<id>, for the adapters that have it. */
  positions: Record<string, Record<string, unknown>[]>;
  /** The parts of api.beefy.finance/vaults and /boosts that the page reads itself. */
  beefy: { vaults: unknown[]; boosts: unknown[] };
  /** USD per unit. */
  rates: { EUR: number; JPY: number; BTC: number };
  /** What the app must show: positions read directly on chain when recording. `amount` is in underlying tokens. */
  expected: { account: string; adapter: string; chainId: number; token: string; amount: number }[];
}

export const recorded = JSON.parse(readFileSync(new URL('../fixtures/recorded.json', import.meta.url), 'utf8')) as Recorded

/**
 * In place of /api/portfolio, a server that keeps the portfolio of the page in memory (the real route is tested by
 * `yarn test:unit`). Call it after useRecordedData.
 */
export async function usePortfolioServer(page: Page) {
  const server = { portfolio: null as (Portfolio & { version: number }) | null }
  await page.route('**/api/portfolio', route => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fulfill({ json: { portfolio: server.portfolio } })
    const { version, ...portfolio } = request.postDataJSON() as Portfolio & { version: number }
    if (version !== (server.portfolio?.version ?? 0)) return route.fulfill({ status: 409, json: { portfolio: server.portfolio } })
    server.portfolio = isEmptyPortfolio(portfolio) ? null : { ...portfolio, version: version + 1 }
    return route.fulfill({ json: { version: server.portfolio?.version ?? 0 } })
  })
  return server
}

const PIXEL = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'

/**
 * Answers every request of the page from the recording: the test needs no network and always sees the same data.
 * The clock is set to the time of the recording (Pendle maturities). Returns the API calls it had no answer for.
 */
export async function useRecordedData(page: Page): Promise<string[]> {
  const unknown: string[] = []
  await page.clock.install({ time: new Date(recorded.recordedAt) }) // keeps running, or debounced inputs never fire

  await page.route(url => url.hostname !== 'localhost', route => {
    const url = route.request().url()
    if (url.includes('frankfurter')) {
      const currency = new URL(url).searchParams.get('from') as 'EUR' | 'JPY'
      return route.fulfill({ json: { rates: { USD: recorded.rates[currency] } } })
    }
    if (url.includes('blockchain.info/ticker')) {
      return route.fulfill({ json: { USD: { last: recorded.rates.BTC } } })
    }
    const beefy = url.match(/api\.beefy\.finance\/(vaults|boosts|apy)/)?.[1]
    if (beefy) {
      return route.fulfill({ json: beefy === 'apy' ? {} : recorded.beefy[beefy as 'vaults' | 'boosts'] })
    }
    if (route.request().resourceType() === 'image') {
      const logo = recorded.stocks.logos[url]
      if (logo) {
        // As each issuer serves them: Coinbase's aren't typed as images.
        const coinbase = new URL(url).hostname === 'api.coinbase.com'
        return route.fulfill({
          contentType: coinbase ? 'binary/octet-stream' : 'image/png',
          headers: coinbase ? { 'x-content-type-options': 'nosniff' } : {},
          body: Buffer.from(logo, 'base64'),
        })
      }
      return route.fulfill({ contentType: 'image/svg+xml', body: PIXEL })
    }
    return route.abort() // wallet connection services
  })

  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const adapter = pathname.match(/^\/api\/adapters\/([\w-]+)$/)?.[1]
    if (adapter) {
      const answer = recorded.adapters[adapter]
      // A new adapter without a recording yet shows nothing here; it doesn't break the smoke test.
      if (!answer) unknown.push(`adapter ${adapter} is not recorded (yarn e2e:record)`)
      return route.fulfill({ json: answer ?? { fetchedAt: 0, opportunities: [], partialFailures: [] } })
    }
    const positions = pathname.match(/^\/api\/positions\/([\w-]+)$/)?.[1]
    if (positions) {
      const answer = recorded.positions[positions]
      if (!answer) unknown.push(`positions ${positions} are not recorded (yarn e2e:record)`)
      return route.fulfill({ json: { positions: answer ?? [], fetchedAt: Date.parse(recorded.recordedAt) } })
    }
    if (pathname === '/api/balances') {
      const { accounts, tokens } = request.postDataJSON() as { accounts: string[]; tokens: { address: string; chainId: number }[] }
      return route.fulfill({
        json: {
          fetchedAt: Date.parse(recorded.recordedAt),
          balances: accounts.flatMap(accountAddress => tokens.map(({ address, chainId }) => ({
            accountAddress,
            tokenAddress: address,
            chainId,
            status: 'success',
            balance: recorded.balances[`${chainId}:${address}:${accountAddress}`.toLowerCase()] ?? '0',
          }))),
        },
      })
    }
    if (pathname === '/api/solana/balances') {
      const { accounts, tokens } = request.postDataJSON() as { accounts: string[]; tokens: string[] }
      return route.fulfill({
        json: {
          fetchedAt: Date.parse(recorded.recordedAt),
          balances: accounts.flatMap(accountAddress => tokens.map(tokenAddress => ({
            accountAddress,
            tokenAddress,
            status: 'success',
            ...(recorded.solana.balances[`${tokenAddress}:${accountAddress}`] ?? { balance: '0', decimals: 0, uiAmount: 0 }),
          }))),
        },
      })
    }
    if (pathname === '/api/stocks/list') {
      return route.fulfill({ json: { stocks: recorded.stockCatalog.stocks, failed: [] } })
    }
    if (pathname === '/api/stocks/prices') {
      const { tokens, mints } = request.postDataJSON() as { tokens?: StockToken[]; mints?: string[] }
      const { prices, volumes } = recorded.stockCatalog
      // `mints`: what a build from before Coinbase stocks were in Explore asks for (the "before" screenshot).
      const asked = tokens ? tokens.map(token => [stockKey(token), stockKey(token)])
        : mints!.map(mint => [mint, `solana:${mint}`])
      const byAsked = <T,>(values: Record<string, T>) =>
        Object.fromEntries(asked.flatMap(([as, key]) => key in values ? [[as, values[key]]] : []))
      return route.fulfill({ json: { prices: byAsked(prices), volumes: byAsked(volumes), failed: [] } })
    }
    if (pathname === '/api/stocks') {
      const { accounts } = request.postDataJSON() as { accounts: string[] }
      // Recorded for the stock wallets together. The other test wallets hold no stock.
      const same = (list: string[]) => [...accounts].sort().join() === [...list].sort().join()
      if (same(recorded.stocks.accounts)) return route.fulfill({ json: recorded.stocks.answer })
      // The Solana ones alone: what a build from before ADR 0019 asks for (the "before" screenshot).
      const xstocks = same(recorded.stocks.accounts.filter(account => !account.startsWith('0x')))
        ? recorded.stocks.answer.stocks.filter(stock => stock.issuer === 'xstocks') : []
      return route.fulfill({
        json: { stocks: xstocks, failures: { lists: [], wallets: [], prices: [] }, fetchedAt: Date.parse(recorded.recordedAt) },
      })
    }
    // Only asked by a server with a database (ADR 0024): takes what is sent, keeps nothing. See usePortfolioServer.
    if (pathname === '/api/portfolio') {
      return route.fulfill({ json: request.method() === 'PUT' ? { version: request.postDataJSON().version + 1 } : { portfolio: null } })
    }
    if (pathname === '/api/sexydai-assets') {
      const { items } = request.postDataJSON() as { items: { address: string; shares: string }[] }
      return route.fulfill({
        json: { assets: items.map(i => ({ status: 'success', assets: recorded.sexyDaiAssets[`${i.address}:${i.shares}`.toLowerCase()] ?? '0' })) },
      })
    }
    unknown.push(`${request.method()} ${pathname}`)
    return route.fulfill({ status: 404, json: { error: 'not recorded' } })
  })
  return unknown
}
