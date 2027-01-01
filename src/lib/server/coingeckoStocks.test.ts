/** The backup price list (ADR 0026). No network: fetch is a fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  coinGeckoListing, coinGeckoPrice, isListingOf, loadCoinGecko, POPULAR_TICKERS, resetCoinGecko, startCoinGeckoRefresh,
  watchStocks,
} from './coingeckoStocks'
import { COINGECKO_MAX_AGE_MS, COINGECKO_REFRESH_INTERVAL_MS, STOCK_WATCH_MAX } from './limits'

const NOW = Date.parse('2027-01-01T09:30:00Z')
const apple = { ticker: 'AAPL', name: 'Apple Inc.' }
const entry = (price: number, more: object = {}) => ({
  symbol: 'aapl', name: 'Apple', asset_type: 'stock',
  tokenized_market_data: { current_price: price, price_change_percentage_24h: -0.24, last_updated: new Date().toISOString() },
  ...more,
})

let price = 338
let status = 200
const fetchMock = vi.fn<(url: string, init?: { headers?: Record<string, string> }) => Promise<Response>>(async url =>
  new Response(JSON.stringify(url.includes('aapl') ? [entry(price)] : []), { status }))
const asked = (call: number) => new URL(fetchMock.mock.calls[call][0]).searchParams.get('symbols')!.split(',')

beforeEach(() => {
  // Not `performance`: lru-cache keeps the object it found, so its `now` is the one to follow the faked Date.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('COINGECKO_API_KEY', '')
  vi.stubEnv('COINGECKO_REFRESH_MINUTES', '')
  fetchMock.mockClear()
  price = 338
  status = 200
  resetCoinGecko()
})
afterEach(() => {
  resetCoinGecko()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('CoinGecko stocks', () => {
  it('takes a stock or ETF with a price of the last 24 h, the change as a fraction', () => {
    expect(coinGeckoListing(entry(10), NOW)).toEqual({ name: 'Apple', price: 10, change24h: -0.0024 })
    expect(coinGeckoListing(entry(10, { asset_type: 'etf' }), NOW)).not.toBeNull()
    expect(coinGeckoListing(entry(10, { asset_type: 'commodity' }), NOW)).toBeNull()
    expect(coinGeckoListing(entry(0), NOW)).toBeNull()
    const old = new Date(NOW - COINGECKO_MAX_AGE_MS).toISOString()
    expect(coinGeckoListing(entry(10, { tokenized_market_data: { current_price: 10, last_updated: old } }), NOW)).toBeNull()
    expect(coinGeckoListing(entry(10, { tokenized_market_data: null }), NOW)).toBeNull()
  })

  it('knows the companies written two ways, only with both names', () => {
    expect(isListingOf({ ticker: 'MSTR', name: 'MicroStrategy' }, 'Strategy')).toBe(true)
    expect(isListingOf({ ticker: 'SPY', name: 'SP500' }, 'SPDR S&P 500 ETF Trust')).toBe(true)
    expect(isListingOf({ ticker: 'MSTR', name: 'Monster' }, 'Strategy')).toBe(false)
    expect(isListingOf({ ticker: 'MSTR', name: 'MicroStrategy' }, 'Another Company')).toBe(false)
    expect(isListingOf({ ticker: 'XYZ', name: 'MicroStrategy' }, 'Strategy')).toBe(false)
  })

  it('waits only for a ticker never read, and sends the key as a header, never in the URL', async () => {
    vi.stubEnv('COINGECKO_API_KEY', 'secret-key')
    expect(coinGeckoPrice(apple)).toBeUndefined()
    await loadCoinGecko(['AAPL', 'CSPX'])
    expect(coinGeckoPrice(apple)).toEqual({ price: 338, priceSource: 'coingecko', change24h: -0.0024 })
    expect(coinGeckoPrice({ ticker: 'CSPX', name: 'Core S&P 500' })).toBeNull() // it has none
    expect(coinGeckoPrice({ ticker: 'AAPL', name: 'Applied Materials' })).toBeNull() // another company
    vi.advanceTimersByTime(COINGECKO_REFRESH_INTERVAL_MS + 1)
    await loadCoinGecko(['AAPL', 'CSPX']) // with a key, the background refresh keeps them
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).not.toContain('secret-key')
    expect(init?.headers).toMatchObject({ 'x-cg-demo-api-key': 'secret-key' })
  })

  it('without a key, reads an old one again behind the answer', async () => {
    await loadCoinGecko(['AAPL'])
    price = 340
    vi.advanceTimersByTime(COINGECKO_REFRESH_INTERVAL_MS + 1)
    await loadCoinGecko(['AAPL'])
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(coinGeckoPrice(apple)?.price).toBe(340)
    expect(fetchMock.mock.calls[0][1]?.headers).not.toHaveProperty('x-cg-demo-api-key')
  })

  it('drops a price not refreshed for 24 h', async () => {
    await loadCoinGecko(['AAPL'])
    status = 500
    vi.advanceTimersByTime(COINGECKO_MAX_AGE_MS + 1)
    await loadCoinGecko(['AAPL'])
    expect(coinGeckoPrice(apple)).toBeUndefined()
  })

  it('does not refresh in the background without a key', async () => {
    expect(startCoinGeckoRefresh()).toBe(false)
    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS * 3)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('with a key, refreshes the popular and watched stocks in one call each interval, slower after a 429', async () => {
    vi.stubEnv('COINGECKO_API_KEY', 'secret-key')
    watchStocks([{ ticker: 'WSM', name: 'Williams-Sonoma' }, apple])
    expect(startCoinGeckoRefresh()).toBe(true)
    expect(startCoinGeckoRefresh()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(asked(0)).toEqual([...POPULAR_TICKERS, 'wsm'])
    expect(POPULAR_TICKERS.length + STOCK_WATCH_MAX).toBeLessThanOrEqual(250)

    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    status = 429
    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS) // refused
    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS) // refused again: then twice as long
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    status = 200
    await vi.advanceTimersByTimeAsync(COINGECKO_REFRESH_INTERVAL_MS)
    expect(fetchMock).toHaveBeenCalledTimes(5)
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain('HTTP 429') // not cut off after a long URL
    expect(logged).not.toContain('secret-key')
  })

  it('takes the interval from COINGECKO_REFRESH_MINUTES', async () => {
    vi.stubEnv('COINGECKO_API_KEY', 'secret-key')
    vi.stubEnv('COINGECKO_REFRESH_MINUTES', '30')
    startCoinGeckoRefresh()
    await vi.advanceTimersByTimeAsync(1)
    await vi.advanceTimersByTimeAsync(29 * 60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
