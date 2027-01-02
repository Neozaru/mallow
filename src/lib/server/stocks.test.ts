import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'
import handler from '@/pages/api/stocks'
import listHandler from '@/pages/api/stocks/list'
import pricesHandler from '@/pages/api/stocks/prices'
import { solanaAddress } from '@/lib/solana'
import { isHeld, type StockListResponse, type StockPricesResponse, type StocksResponse } from '@/lib/stocks'
import { getFeatures } from './features'
import {
  FORCE_RATE_LIMITS, RATE_LIMITS, SHORT_CACHE_TTL_MS, STOCK_LIST_CACHE_TTL_MS, STOCK_PRICE_CACHE_TTL_MS,
  STOCK_PRICE_MAX_AGE_MS,
} from './limits'
import { resetRateLimits } from './rateLimit'
import { clearSolanaBalancesCache } from './solanaBalancesCache'
import { clearStockListCache, fetchStockList, getStockList } from './stockList'
import { loadCoinGecko, resetCoinGecko } from './coingeckoStocks'
import { clearStockPriceCache, hasSplitAround, jupiterPrice, stockPriceReadsDone } from './stockPrices'
import { clearStockVolumeCache } from './stockVolumes'

// Samples: live answers of 2026-12-29 (ADR 0017), trimmed.
const AAPLX = solanaAddress('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp')
const NFLXX = solanaAddress('XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL')
const WMSX = solanaAddress('Xs6debZjNw2y4JX8ryFWUhZgXCSjfbWdWe9r72jNjU1')
const WALLET = solanaAddress('11111111111111111111111111111112')
const OTHER_WALLET = solanaAddress('11111111111111111111111111111113')
const NOW = Date.parse('2026-12-29T01:15:00Z')

const LOGO = 'https://xstocks-metadata.backed.fi/logos/tokens/AAPLx.png'
const asset = (symbol: string, name: string, ticker: string, isin: string, address: string, logo?: unknown) => ({
  name: `${name} xStock`, symbol, isin: `CH-${symbol}`, underlying: { symbol: ticker, isin }, logo,
  deployments: [{ network: 'Ethereum', address: '0x1' }, { network: 'Solana', address }],
})
const SAMPLE_PAGES = [
  [asset('AAPLx', 'Apple', 'AAPL', 'US0378331005', AAPLX, LOGO), asset('NFLXx', 'Netflix', 'NFLX', 'US64110L1061', NFLXX)],
  [asset('WMSx', 'Williams-Sonoma', 'WSM', 'US9699041011', WMSX)],
]
let PAGES = SAMPLE_PAGES

// For Explore, which lists both issuers: AAPLc of the Coinbase list, minted. More in coinbaseStocks.test.ts.
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb'
const COINBASE = [{
  contract_address: AAPLC, symbol: 'AAPLc', name: 'Apple Inc.', isin: 'US0378331005', decimals: 8,
  first_mint_date: '2026-08-12T12:54:19Z',
}]

const JUPITER: Record<string, object> = {
  [AAPLX]: {
    usdPrice: 343.5559888949208, priceChange24h: -0.3063242898152656, liquidity: 524744.208927502,
    scaledUiConfig: { multiplier: 1.0032690125398187, newMultiplierEffectiveAt: '2026-11-12T01:30:00Z' },
  },
  // Multiplier 10 since a split: the price is per share.
  [NFLXX]: { usdPrice: 64.18, priceChange24h: -1.33, liquidity: 3502, scaledUiConfig: { newMultiplierEffectiveAt: '2025-11-16T23:55:00Z' } },
  [WMSX]: {},
}

/** Raw balances with 8 decimals, and what the RPC shows: raw × multiplier. */
const HOLDINGS: Record<string, [mint: string, amount: string, uiAmountString: string][]> = {
  [WALLET]: [[AAPLX, '33266799437', '333.9328989'], [NFLXX, '1406400000', '140.64'], [WMSX, '200000000', '2']],
  [OTHER_WALLET]: [[NFLXX, '100000000', '10']],
}

let failing: string[] = [] // parts of URLs, or wallets, that answer 500
let upcoming: object[] = []

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let gecko: object[] = [] // CoinGecko's stocks: none unless a test says so
let issuerQuote: number | null = 114.5
const geckoStock = (symbol: string, name: string, price: number, percent = 1.5) => ({
  symbol, name, asset_type: 'stock',
  tokenized_market_data: { current_price: price, price_change_percentage_24h: percent, last_updated: new Date().toISOString() },
})

async function answerFetch(url: string, init?: { body?: string }) {
  if (failing.some(part => url.includes(part))) return json({}, 500)
  if (init?.body) {
    const { params: [account, { programId }] } = JSON.parse(init.body)
    if (failing.includes(account)) return json({ error: { code: 429 } }, 429)
    const value = programId.startsWith('Tokenz')
      ? (HOLDINGS[account] ?? []).map(([mint, amount, uiAmountString]) =>
        ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals: 8, uiAmountString } } } } } }))
      : []
    return json({ result: { value } })
  }
  const { pathname, searchParams, hostname } = new URL(url)
  if (hostname === 'api.coingecko.com') {
    const asked = searchParams.get('symbols')!.split(',')
    return json(gecko.filter(stock => asked.includes((stock as { symbol: string }).symbol)))
  }
  if (hostname === 'api.coinbase.com') return json({ tokens: COINBASE })
  if (pathname.startsWith('/tokens/v2/')) return json([]) // no volume: see stockVolumes.test.ts
  if (hostname === 'api.jup.ag') {
    return json(Object.fromEntries(searchParams.get('ids')!.split(',').flatMap(id => JUPITER[id] ? [[id, JUPITER[id]]] : [])))
  }
  if (pathname.endsWith('/corporate-actions/upcoming')) return json({ nodes: upcoming })
  if (pathname.endsWith('/price-data')) return json({ quote: issuerQuote })
  const page = Number(searchParams.get('page'))
  return json({ nodes: PAGES[page], page: { currentPage: page, hasNextPage: page < PAGES.length - 1 } })
}
const fetchMock = vi.fn(answerFetch)

const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => url.includes(part)).length

async function call(accounts: unknown, query: Record<string, string> = {}, method = 'POST') {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  const req = { method, body: { accounts }, query, headers: {}, socket: { remoteAddress: '1.2.3.4' } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: StocksResponse }
}
const row = (answer: { body: StocksResponse }, symbol: string) => answer.body.stocks.find(s => s.symbol === symbol)!

/** lru-cache reads performance.now(), which fake timers don't move: make it follow the faked Date. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  failing = []
  upcoming = []
  gecko = []
  issuerQuote = 114.5
  PAGES = SAMPLE_PAGES
  resetCoinGecko()
  clearStockListCache()
  clearStockPriceCache()
  clearStockVolumeCache()
  clearSolanaBalancesCache()
  resetRateLimits()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('stock list', () => {
  it('reads every page and keeps the Solana address of each listing, by underlying ISIN', async () => {
    const list = await fetchStockList()
    expect(list.map(s => s.ticker)).toEqual(['AAPL', 'NFLX', 'WSM'])
    expect(list[0]).toEqual({
      isin: 'US0378331005', ticker: 'AAPL', name: 'Apple',
      versions: [{ issuer: 'xstocks', chainId: 'solana', address: AAPLX, symbol: 'AAPLx', logo: LOGO }],
    })
  })

  it('keeps a logo only as https on the issuer\'s host, and lists the stock without one', async () => {
    const refused = [
      undefined, null, '', 'not a url', 42,
      'http://xstocks-metadata.backed.fi/logos/tokens/AAPLx.png',
      'https://example.com/AAPLx.png',
      'https://xstocks-metadata.backed.fi.example.com/AAPLx.png',
      'https://xstocks-metadata.backed.fi@example.com/AAPLx.png',
      'data:image/png;base64,AAAA',
    ]
    for (const logo of refused) {
      fetchMock.mockImplementationOnce(async () =>
        json({ nodes: [asset('AAPLx', 'Apple', 'AAPL', 'US0378331005', AAPLX, logo)], page: { hasNextPage: false } }))
      expect((await fetchStockList())[0].versions[0].logo, String(logo)).toBeNull()
    }
  })

  it('fails on a missing page, and on a list with no asset', async () => {
    failing = ['page=1']
    await expect(fetchStockList()).rejects.toThrow('HTTP 500')
    fetchMock.mockImplementationOnce(async () => json({ nodes: [], page: { hasNextPage: false } }))
    await expect(fetchStockList()).rejects.toThrow('no asset')
    fetchMock.mockImplementationOnce(async () => json({ nodes: PAGES[0] }))
    await expect(fetchStockList()).rejects.toThrow('hasNextPage')
  })

  it('is cached 6 h, and a failed refresh keeps the last list', async () => {
    const first = await getStockList('xstocks')
    await getStockList('xstocks')
    expect(calls('/assets?page=')).toBe(2)
    vi.advanceTimersByTime(STOCK_LIST_CACHE_TTL_MS + 1)
    failing = ['/assets?page=']
    expect(await getStockList('xstocks')).toEqual(first)
    failing = []
    await getStockList('xstocks')
    expect(calls('/assets?page=')).toBe(5) // 2, the failed one, then both pages again
  })
})

describe('stock price rules', () => {
  const entry = { usdPrice: 10, priceChange24h: 2, liquidity: 5000 }

  it('takes Jupiter only with a price and at least $1,000 of liquidity, the change as a fraction', () => {
    expect(jupiterPrice(entry, NOW)).toEqual({ price: 10, priceSource: 'jupiter', change24h: 0.02 })
    expect(jupiterPrice({ ...entry, liquidity: 999 }, NOW)).toBeNull()
    expect(jupiterPrice({ ...entry, liquidity: undefined }, NOW)).toBeNull()
    expect(jupiterPrice({ liquidity: 5000 }, NOW)).toBeNull()
    expect(jupiterPrice(undefined, NOW)).toBeNull()
    expect(jupiterPrice({ ...entry, priceChange24h: undefined }, NOW)?.change24h).toBeNull()
  })

  it('hides the change for 25 h after a multiplier change', () => {
    const at = (hoursAgo: number) => ({ ...entry, scaledUiConfig: { newMultiplierEffectiveAt: new Date(NOW - hoursAgo * 3_600_000).toISOString() } })
    expect(jupiterPrice(at(24), NOW)?.change24h).toBeNull()
    expect(jupiterPrice(at(26), NOW)?.change24h).toBe(0.02)
    expect(jupiterPrice(at(-24), NOW)?.change24h).toBe(0.02) // not in force yet
  })

  it('sees a split announced within 2 days, not a dividend or a cancelled one', () => {
    const split = (days: number, more: object = {}) =>
      ({ nodes: [{ caType: 'ForwardSplit', status: 'Scheduled', effectiveTimeUtc: new Date(NOW + days * 86_400_000).toISOString(), ...more }] })
    expect(hasSplitAround(split(1), 'AAPLx', NOW)).toBe(true)
    expect(hasSplitAround(split(3), 'AAPLx', NOW)).toBe(false)
    expect(hasSplitAround(split(1, { effectiveTimeUtc: null }), 'AAPLx', NOW)).toBe(true)
    expect(hasSplitAround(split(1, { status: 'Cancelled' }), 'AAPLx', NOW)).toBe(false)
    expect(hasSplitAround(split(1, { caType: 'CashDividend' }), 'AAPLx', NOW)).toBe(false)
    expect(() => hasSplitAround({}, 'AAPLx', NOW)).toThrow()
  })

  it('holds a stock worth $1, or without a price at least 0.001 share', () => {
    expect(isHeld({ amount: 1, value: 1 })).toBe(true)
    expect(isHeld({ amount: 1, value: 0.99 })).toBe(false)
    expect(isHeld({ amount: 0.001, value: null })).toBe(true)
    expect(isHeld({ amount: 0.0009, value: null })).toBe(false)
  })
})

describe('POST /api/stocks', () => {
  it('sums the wallets, and values the adjusted amount at the price per share', async () => {
    const answer = await call([WALLET, OTHER_WALLET, WALLET]) // sent twice, counted once
    expect(answer.statusCode).toBe(200)
    expect(answer.body.failures).toEqual({ lists: [], wallets: [], prices: [] })
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLx', 'NFLXx', 'WMSx'])
    expect(row(answer, 'AAPLx')).toMatchObject({
      isin: 'US0378331005', name: 'Apple', ticker: 'AAPL', address: AAPLX, amount: 333.9328989, priceSource: 'jupiter', logo: LOGO,
    })
    expect(row(answer, 'NFLXx').logo).toBeNull()
    expect(row(answer, 'AAPLx').value).toBeCloseTo(114_724.64, 0)
    expect(row(answer, 'AAPLx').change24h).toBeCloseTo(-0.003063, 6)
    // NFLXx: 15.064 raw tokens × 10 = 150.64 shares, × the price per share. The multiplier is counted once.
    expect(row(answer, 'NFLXx').amount).toBe(150.64)
    expect(row(answer, 'NFLXx').value).toBeCloseTo(150.64 * 64.18, 6)
    // No Jupiter price: the issuer's quote, without a change.
    expect(row(answer, 'WMSx')).toMatchObject({ price: 114.5, priceSource: 'issuer', change24h: null, value: 229 })
  })

  it('says which wallets hold each stock, in the order they were sent', async () => {
    const answer = await call([OTHER_WALLET, WALLET])
    expect(row(answer, 'AAPLx').holders).toEqual([WALLET])
    // One row for both, with the sum.
    expect(answer.body.stocks.filter(s => s.symbol === 'NFLXx')).toHaveLength(1)
    expect(row(answer, 'NFLXx')).toMatchObject({ amount: 150.64, holders: [OTHER_WALLET, WALLET] })
  })

  it('gives no price rather than an issuer quote close to a split, or when splits cannot be checked', async () => {
    upcoming = [{ caType: 'ReverseSplit', status: 'Scheduled', effectiveTimeUtc: '2026-12-30T00:00:00Z' }]
    let answer = await call([WALLET])
    expect(row(answer, 'WMSx')).toMatchObject({ amount: 2, price: null, value: null })
    expect(answer.body.failures.prices).toEqual(['WMSx'])

    clearStockPriceCache()
    upcoming = []
    failing = ['corporate-actions']
    answer = await call([WALLET])
    expect(row(answer, 'WMSx').price).toBeNull()
  })

  it('falls back to the issuer when Jupiter fails, and tries again soon', async () => {
    failing = ['api.jup.ag']
    let answer = await call([WALLET])
    expect(row(answer, 'AAPLx')).toMatchObject({ price: 114.5, priceSource: 'issuer', change24h: null })
    failing = []
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS + 1)
    answer = await call([WALLET])
    expect(row(answer, 'AAPLx').priceSource).toBe('issuer') // at once
    await stockPriceReadsDone()
    answer = await call([WALLET])
    expect(row(answer, 'AAPLx').priceSource).toBe('jupiter')
  })

  it('keeps prices 60 s, serves the saved one when a source fails, and refetches on force', async () => {
    await call([WALLET])
    await call([WALLET])
    expect(calls('api.jup.ag')).toBe(1)
    await call([WALLET], { force: '1' })
    expect(calls('api.jup.ag')).toBe(2)
    vi.advanceTimersByTime(STOCK_PRICE_CACHE_TTL_MS + 1)
    failing = ['api.jup.ag', '/price-data']
    for (let i = 0; i < 2; i++) {
      const answer = await call([WALLET])
      expect(row(answer, 'AAPLx')).toMatchObject({ price: 343.5559888949208, priceSource: 'jupiter' })
      expect(row(answer, 'WMSx')).toMatchObject({ price: 114.5, priceSource: 'issuer' })
      expect(answer.body.failures.prices).toEqual([])
      await stockPriceReadsDone()
    }
    // Forced, too: a failing source leaves the saved price.
    expect(row(await call([WALLET], { force: '1' }), 'AAPLx').price).toBe(343.5559888949208)
  })

  it('answers with saved prices without waiting for any price source', async () => {
    await call([WALLET])
    vi.advanceTimersByTime(STOCK_PRICE_CACHE_TTL_MS + 1)
    let answerSources = () => {}
    const held = new Promise<void>(resolve => { answerSources = resolve })
    fetchMock.mockImplementation(async (url: string, init?: { body?: string }) => {
      if (/api\.jup\.ag|price-data|corporate-actions|coingecko/.test(url)) await held
      return answerFetch(url, init)
    })
    try {
      const saved = await call([WALLET])
      expect(saved.body.stocks.map(s => s.price)).toEqual([343.5559888949208, 64.18, 114.5])
    } finally {
      answerSources()
      await stockPriceReadsDone()
      fetchMock.mockImplementation(answerFetch)
    }
  })

  it('does not use an expired saved price', async () => {
    await call([WALLET])
    vi.advanceTimersByTime(STOCK_PRICE_MAX_AGE_MS + 1)
    failing = ['api.jup.ag', '/price-data']
    const answer = await call([WALLET])
    expect(row(answer, 'AAPLx')).toMatchObject({ price: null, value: null })
    expect(answer.body.failures.prices).toEqual(['AAPLx', 'NFLXx', 'WMSx'])
  })

  it('never carries a saved price across a multiplier change', async () => {
    const before = JUPITER[AAPLX]
    JUPITER[AAPLX] = { ...before, scaledUiConfig: { newMultiplierEffectiveAt: new Date(NOW + 5 * 60_000).toISOString() } }
    try {
      await call([WALLET])
      vi.advanceTimersByTime(6 * 60_000)
      failing = ['api.jup.ag', '/price-data']
      const answer = await call([WALLET])
      expect(row(answer, 'AAPLx').price).toBeNull()
      expect(row(answer, 'NFLXx').price).toBe(64.18) // no change of its own
    } finally {
      JUPITER[AAPLX] = before
    }
  })

  it('names what it could not read, never as "nothing held"', async () => {
    failing = [OTHER_WALLET]
    let answer = await call([WALLET, OTHER_WALLET])
    expect(answer.body.failures.wallets).toEqual([{ address: OTHER_WALLET, chainId: 'solana' }])
    expect(row(answer, 'NFLXx').amount).toBe(140.64)

    clearStockListCache()
    failing = ['/assets?page=']
    answer = await call([WALLET])
    expect(answer.statusCode).toBe(200)
    expect(answer.body).toMatchObject({ stocks: [], failures: { lists: ['xstocks'] } })
  })

  it('refuses bad input, and limits each visitor', async () => {
    expect((await call([WALLET], {}, 'GET')).statusCode).toBe(405)
    expect((await call('nope')).statusCode).toBe(400)
    expect((await call(['0x833589fcd6edb6e08f4c7c32d4f71b54bda0291'])).statusCode).toBe(400)
    expect((await call(Array(21).fill(WALLET))).statusCode).toBe(400)
    expect((await call(Array(21).fill('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'))).statusCode).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()

    const accounts = Array(20).fill(WALLET)
    for (let used = 0; used < FORCE_RATE_LIMITS.stocks; used += 20) {
      expect((await call(accounts, { force: '1' })).statusCode).toBe(200)
    }
    expect((await call(accounts, { force: '1' })).statusCode).toBe(429)
    for (let used = FORCE_RATE_LIMITS.stocks; used < RATE_LIMITS.stocks; used += 20) {
      expect((await call(accounts)).statusCode).toBe(200)
    }
    expect((await call(accounts)).statusCode).toBe(429)
  })
})

describe('the backup price (ADR 0026)', () => {
  beforeEach(() => { issuerQuote = null })

  it('values a stock without a price of its own at CoinGecko\'s price per share, marked', async () => {
    gecko = [geckoStock('wsm', 'Williams-Sonoma', 200, 2), geckoStock('nflx', 'Netflix', 62)]
    const answer = await call([WALLET])
    expect(row(answer, 'WMSx')).toMatchObject(
      { price: 200, priceSource: 'coingecko', change24h: 0.02, changeFromBackup: true, value: 400 })
    // A token with its own price keeps it, and its own change.
    expect(row(answer, 'NFLXx')).toMatchObject({ price: 64.18, priceSource: 'jupiter' })
    expect(row(answer, 'NFLXx').changeFromBackup).toBeUndefined()
    expect(answer.body.failures.prices).toEqual([])
    // Asked only for the stock that lacks something.
    expect(calls('symbols=wsm')).toBe(1)
    expect(calls('api.coingecko.com')).toBe(1)
    const prices = await getPrices([WMSX])
    expect(prices.body.prices[key(WMSX)]).toEqual({ price: 200, priceSource: 'coingecko', change24h: 0.02, changeFromBackup: true })
    expect(prices.body.failed).toEqual([])
  })

  it('counts the multiplier once: shares × the price per share', async () => {
    gecko = [geckoStock('nflx', 'Netflix', 62)]
    failing = ['api.jup.ag']
    const answer = await call([WALLET])
    expect(row(answer, 'NFLXx').value).toBeCloseTo(140.64 * 62, 6) // 14.064 raw tokens × 10
  })

  it('never takes another company\'s price', async () => {
    gecko = [geckoStock('wsm', 'Wall Street Memes', 200)]
    const answer = await call([WALLET])
    expect(row(answer, 'WMSx')).toMatchObject({ price: null, value: null, priceSource: null })
    expect(answer.body.failures.prices).toEqual(['WMSx'])
  })

  it('gives none close to a split, or when splits cannot be checked', async () => {
    gecko = [geckoStock('wsm', 'Williams-Sonoma', 200)]
    upcoming = [{ caType: 'ReverseSplit', status: 'Scheduled', effectiveTimeUtc: '2026-12-30T00:00:00Z' }]
    expect(row(await call([WALLET]), 'WMSx').price).toBeNull()
    clearStockPriceCache()
    upcoming = []
    failing = ['corporate-actions']
    expect(row(await call([WALLET]), 'WMSx').price).toBeNull()
  })

  it('gives its change to a price that has none', async () => {
    issuerQuote = 114.5
    gecko = [geckoStock('wsm', 'Williams-Sonoma', 200, -3)]
    const answer = await call([WALLET])
    expect(row(answer, 'WMSx')).toMatchObject(
      { price: 114.5, priceSource: 'issuer', change24h: -0.03, changeFromBackup: true, value: 229 })
  })

  it('does not wait for a source when the saved price has expired and there is a backup', async () => {
    gecko = [geckoStock('aapl', 'Apple', 340)]
    await call([WALLET])
    // CoinGecko's list has Apple from now on: as the background refresh keeps it.
    await loadCoinGecko(['aapl'])
    vi.advanceTimersByTime(STOCK_PRICE_MAX_AGE_MS + 1)
    const answer = await call([WALLET])
    expect(row(answer, 'AAPLx')).toMatchObject({ price: 340, priceSource: 'coingecko' })
    await stockPriceReadsDone()
    expect(row(await call([WALLET]), 'AAPLx').priceSource).toBe('jupiter')
  })

  it.each([
    ['a split is close', () => { upcoming = [{ caType: 'ForwardSplit', effectiveTimeUtc: '2026-12-30T00:00:00Z' }] }],
    ['splits cannot be checked', () => { failing = ['corporate-actions'] }],
  ])('reads the source of an expired price when %s, as the backup is refused', async (_, refuse) => {
    gecko = [geckoStock('aapl', 'Apple', 340)]
    await call([WALLET])
    await loadCoinGecko(['aapl'])
    vi.advanceTimersByTime(STOCK_PRICE_MAX_AGE_MS + 1)
    refuse()
    expect(row(await call([WALLET]), 'AAPLx')).toMatchObject({ price: 343.5559888949208, priceSource: 'jupiter' })
    // The same in Explore.
    vi.advanceTimersByTime(STOCK_PRICE_MAX_AGE_MS + 1)
    expect((await getPrices([AAPLX])).body.prices[key(AAPLX)].priceSource).toBe('jupiter')
  })
})

async function callRoute<T>(route: typeof listHandler, method: string, body?: unknown, ip = '1.2.3.4') {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (answer: unknown) => { res.body = answer; return res }
  const req = { method, body, query: {}, headers: {}, socket: { remoteAddress: ip } }
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: T }
}
const getList = () => callRoute<StockListResponse>(listHandler, 'GET')
const askPrices = (tokens: unknown, ip?: string) => callRoute<StockPricesResponse>(pricesHandler, 'POST', { tokens }, ip)
const solana = (address: string) => ({ chainId: 'solana', address })
const key = (mint: string) => `solana:${mint}`
const getPrices = (mints: string[], ip?: string) => askPrices(mints.map(solana), ip)

describe('GET /api/stocks/list', () => {
  it('lists every stock without a price, the xStocks list reversed, with Coinbase\'s after the same share', async () => {
    const answer = await getList()
    expect(answer.statusCode).toBe(200)
    expect(answer.body.failed).toEqual([])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['WMSx', 'NFLXx', 'AAPLx', 'AAPLc'])
    expect(answer.body.stocks[2]).toEqual(
      { issuer: 'xstocks', chainId: 'solana', address: AAPLX, symbol: 'AAPLx', name: 'Apple', ticker: 'AAPL', logo: LOGO })
    expect(calls('api.jup.ag') + calls('/price-data') + calls('coins.llama.fi')).toBe(0)
  })

  it('answers 502, never an empty list, when no list was ever read', async () => {
    failing = ['/assets?page=', 'api.coinbase.com']
    const answer = await getList()
    expect(answer.statusCode).toBe(502)
    expect(answer.body).not.toHaveProperty('stocks')
  })

  it('takes GET only, and limits each visitor', async () => {
    expect((await callRoute(listHandler, 'POST')).statusCode).toBe(405)
    for (let i = 0; i < RATE_LIMITS['stock-list']; i++) expect((await getList()).statusCode).toBe(200)
    expect((await getList()).statusCode).toBe(429)
  })
})

describe('FEATURE_STOCKS', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('is on unless set to off, false or 0', () => {
    for (const value of [undefined, '', 'on', '1', 'true']) {
      vi.stubEnv('FEATURE_STOCKS', value)
      expect(getFeatures(), String(value)).toMatchObject({ stocks: true })
    }
    for (const value of ['off', 'OFF', ' false ', '0']) {
      vi.stubEnv('FEATURE_STOCKS', value)
      expect(getFeatures(), value).toMatchObject({ stocks: false })
    }
  })

  it('off: every stock route answers 404 and calls no outside source', async () => {
    vi.stubEnv('FEATURE_STOCKS', 'off')
    for (const answer of [await call([WALLET]), await getList(), await getPrices([AAPLX])]) { // every stock route
      expect(answer.statusCode).toBe(404)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('POST /api/stocks/prices', () => {
  it('prices the listed mints, with the rules of the Dashboard', async () => {
    const answer = await getPrices([AAPLX, WMSX, AAPLX])
    expect(answer.statusCode).toBe(200)
    expect(Object.keys(answer.body.prices).sort()).toEqual([key(AAPLX), key(WMSX)].sort())
    expect(answer.body.prices[key(AAPLX)]).toMatchObject({ price: 343.5559888949208, priceSource: 'jupiter' })
    expect(answer.body.prices[key(WMSX)]).toEqual({ price: 114.5, priceSource: 'issuer', change24h: null })
    expect(answer.body.failed).toEqual([])
    expect(calls('api.coinbase.com')).toBe(0) // no Base token: its list isn't needed
  })

  it('refuses a token that is not listed, more than 10, and anything but a POST of tokens', async () => {
    const usdc = { chainId: 8453, address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' }
    const refused = [
      'nope', ['nope'], [null], [solana(usdc.address)], [{ chainId: 1, address: AAPLC }],
      [{ chainId: 8453, address: AAPLX }], Array(11).fill(solana(AAPLX)),
    ]
    for (const tokens of refused) {
      expect((await askPrices(tokens)).statusCode, JSON.stringify(tokens)).toBe(400)
    }
    expect((await callRoute(pricesHandler, 'GET')).statusCode).toBe(405)
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await getPrices([AAPLX, WALLET])).statusCode).toBe(400)
    expect((await askPrices([usdc])).statusCode).toBe(400) // not a price proxy on Base either
    expect(calls('api.jup.ag') + calls('/price-data') + calls('coins.llama.fi')).toBe(0)
  })

  it('answers 502 when the list cannot be read', async () => {
    failing = ['/assets?page=']
    expect((await getPrices([AAPLX])).statusCode).toBe(502)
  })

  it('names a price missing because a read failed, also from the cache, not a stock that has none', async () => {
    // A split is close: there is no price, and nothing failed.
    upcoming = [{ caType: 'ForwardSplit', status: 'Scheduled', effectiveTimeUtc: '2026-12-30T00:00:00Z' }]
    let answer = await getPrices([WMSX])
    expect(answer.body.prices[key(WMSX)].price).toBeNull()
    expect(answer.body.failed).toEqual([])

    clearStockPriceCache()
    upcoming = []
    failing = ['/price-data']
    fetchMock.mockClear()
    for (let i = 0; i < 2; i++) {
      answer = await getPrices([AAPLX, WMSX])
      expect(answer.body.failed).toEqual([key(WMSX)])
    }
    expect(calls('/assets/WMSx/price-data')).toBe(1) // the failure is cached

    // Jupiter fails and the issuer answers: there is a price, so no warning.
    clearStockPriceCache()
    failing = ['api.jup.ag']
    answer = await getPrices([AAPLX])
    expect(answer.body.prices[key(AAPLX)].priceSource).toBe('issuer')
    expect(answer.body.failed).toEqual([])
  })

  it('makes one Jupiter call for the first page of a visit, none for the same page again, one per "Show more"', async () => {
    const mints = [...'23456789ABCDEFGHJKLMNPQRS'].map(digit => solanaAddress('1'.repeat(31) + digit))
    PAGES = [mints.map((mint, i) => asset(`S${i}x`, `Stock ${i}`, `S${i}`, `US${i}`, mint))]
    const listed = (await getList()).body.stocks.map(s => s.address as SolanaAddress)
    expect(calls('api.jup.ag')).toBe(0)
    await getPrices(listed.slice(0, 10))
    expect([calls('api.jup.ag/price/'), calls('api.jup.ag/tokens/')]).toEqual([1, 1]) // the prices, the volumes
    await getPrices(listed.slice(0, 10))
    expect(calls('api.jup.ag')).toBe(2)
    await getPrices(listed.slice(10, 20))
    // The volumes of the next rows came with the first page's: one call holds 100.
    expect([calls('api.jup.ag/price/'), calls('api.jup.ag/tokens/')]).toEqual([2, 1])
    // Without any Jupiter price, at most 2 issuer calls a row.
    expect(calls('/price-data') + calls('/corporate-actions/upcoming')).toBe(40)
  })

  it('limits each visitor by the number of tokens', async () => {
    const page = Array(10).fill(AAPLX)
    for (let used = 0; used < RATE_LIMITS['stock-prices']; used += 10) expect((await getPrices(page)).statusCode).toBe(200)
    expect((await getPrices([AAPLX])).statusCode).toBe(429)
    expect((await getPrices([AAPLX], '5.6.7.8')).statusCode).toBe(200)
  })
})
