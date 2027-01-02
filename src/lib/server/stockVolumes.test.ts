import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { solanaAddress } from '@/lib/solana'
import { formatVolume, sortByVolume, type Stock, type StockToken } from '@/lib/stocks'
import { readStockListing } from '@/pages/api/stocks/list'
import {
  STOCK_VOLUME_JUPITER_INTERVAL_MS, STOCK_VOLUME_MAX_AGE_MS, STOCK_VOLUME_MAX_FAILURES, STOCK_VOLUME_REFRESH_INTERVAL_MS,
  STOCK_VOLUME_RETRY_MS,
} from './limits'
import {
  dexScreenerVolume, jupiterVolume, refreshStockVolumes, resetStockVolumes, startStockVolumeRefresh, stockVolume,
  stockVolumesPending,
} from './stockVolumes'

const AAPLX = solanaAddress('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp')
const WMSX = solanaAddress('Xs6debZjNw2y4JX8ryFWUhZgXCSjfbWdWe9r72jNjU1')
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb'
const aaplx: StockToken = { chainId: 'solana', address: AAPLX }
const wmsx: StockToken = { chainId: 'solana', address: WMSX }
const aaplc: StockToken = { chainId: 8453, address: AAPLC }
const NOW = Date.parse('2027-01-02T07:45:00Z')

const lists = vi.hoisted(() => ({ stocks: [] as unknown[], failed: [] as string[] }))
vi.mock('./stockList', () => ({ getStockLists: async () => lists }))

const xstock = (address: string, symbol: string) =>
  ({ issuer: 'xstocks', chainId: 'solana', address, symbol, logo: null })
const STOCKS = [
  { isin: 'US92', ticker: 'WMS', name: 'Advanced Drainage', versions: [xstock(WMSX, 'WMSx')] },
  {
    isin: 'US03', ticker: 'AAPL', name: 'Apple', versions: [
      xstock(AAPLX, 'AAPLx'),
      { issuer: 'coinbase', chainId: 8453, address: AAPLC, symbol: 'AAPLc', logo: null, minted: true },
    ],
  },
] as unknown as Stock[]

const pool = (base: string, quote: string, h24?: number) =>
  ({ baseToken: { address: base }, quoteToken: { address: quote }, volume: h24 === undefined ? {} : { h24 } })

const TOKENS = [
  { id: AAPLX, stats24h: { buyVolume: 90_000, sellVolume: 110_000, buyOrganicVolume: 2_000 } },
  { id: WMSX }, // listed by Jupiter without any trade
]
const POOLS = [
  pool(AAPLC, '0xusdc', 1_900_000),
  pool(AAPLC.toLowerCase(), '0xweth', 600_000),
  pool('0xother', AAPLC, 100_000), // the stock on the quote side
  pool(AAPLC, '0xquiet'), // no trade: DexScreener leaves `h24` out
  pool('0xother', '0xusdc', 5_000_000), // not this token
]

let failing: string[] = [] // parts of URLs that answer 500
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
async function answerFetch(url: string) {
  if (failing.some(part => url.includes(part))) return json({}, 500)
  return json(url.includes('api.jup.ag') ? TOKENS : POOLS)
}
const fetchMock = vi.fn(answerFetch)
const urls = () => fetchMock.mock.calls.map(([url]) => url)

/** A whole pass, its pauses included. */
async function pass() {
  const complete = refreshStockVolumes()
  await vi.runAllTimersAsync()
  return complete
}

beforeEach(() => {
  // Not `performance`: lru-cache keeps the real object, whose `now` is replaced below.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('FEATURE_STOCKS', '')
  fetchMock.mockReset().mockImplementation(answerFetch)
  lists.stocks = STOCKS
  lists.failed = []
  failing = []
  resetStockVolumes()
})
afterEach(() => {
  resetStockVolumes()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('24h volume of a stock token (issue #173)', () => {
  it('adds Jupiter\'s buys and sells, and every pool of the token', async () => {
    expect(jupiterVolume(TOKENS[0])).toBe(200_000)
    expect(dexScreenerVolume(POOLS, AAPLC)).toBe(2_600_000)
    expect(await pass()).toBe(true)
    expect([aaplx, aaplc, wmsx].map(stockVolume)).toEqual([200_000, 2_600_000, null])
    expect(urls()).toEqual([
      `https://api.jup.ag/tokens/v2/search?query=${AAPLX},${WMSX}`, // Explore's order: the issuer's list reversed
      `https://api.dexscreener.com/token-pairs/v1/base/${AAPLC}`,
    ])
  })

  it('is unknown, never 0, when nothing was traded or said', () => {
    expect(jupiterVolume(undefined)).toBeNull()
    expect(jupiterVolume({ stats24h: { buyVolume: 0, sellVolume: 0 } })).toBeNull()
    expect(dexScreenerVolume([], AAPLC)).toBeNull()
    expect(dexScreenerVolume([pool(AAPLC, '0xusdc')], AAPLC)).toBeNull()
  })

  it('is written short, and "—" when unknown', () => {
    expect([1_913_844, 42_000, 895_707, 12.4, 0.2, null, 0].map(formatVolume))
      .toEqual(['$1.9M', '$42K', '$896K', '$12', '<$1', '—', '—'])
  })
})

describe('Explore\'s stocks, most traded first (ADR 0027)', () => {
  const listed = async () => (await readStockListing()).stocks.map(s => [s.symbol, s.volume24h])

  it('puts the highest volume first, the unknown ones last in their own order', () => {
    const stocks = [null, 5, null, 9].map((volume24h, i) => ({ i, volume24h }))
    expect(sortByVolume(stocks).map(s => s.i)).toEqual([3, 1, 0, 2])
  })

  it('lists them as they come until the first pass has ended, then by volume', async () => {
    expect(await listed()).toEqual([['AAPLx', null], ['AAPLc', null], ['WMSx', null]])
    expect((await readStockListing()).volumesPending).toBe(true)
    await pass()
    expect(await listed()).toEqual([['AAPLc', 2_600_000], ['AAPLx', 200_000], ['WMSx', null]])
    expect((await readStockListing()).volumesPending).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2) // a request reads no volume
  })

  it('saves a pass\'s volumes all at once, and spaces its calls', async () => {
    lists.stocks = Array.from({ length: 150 }, (_, i) => ({
      isin: `US${i}`, ticker: `S${i}`, name: `Stock ${i}`,
      versions: [xstock(i === 149 ? AAPLX : `${i}`, `S${i}x`)],
    }))
    const running = refreshStockVolumes()
    await vi.advanceTimersByTimeAsync(STOCK_VOLUME_JUPITER_INTERVAL_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1) // 100 mints a call
    expect(stockVolume(aaplx)).toBeNull() // read by the first call, not saved yet
    expect(stockVolumesPending()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await running
    expect(stockVolume(aaplx)).toBe(200_000)
  })

  it('tries a failed call once more, and keeps the last volume for 3 h at most', async () => {
    await pass()
    failing = ['api.jup.ag']
    fetchMock.mockClear()
    await pass()
    expect(urls().filter(url => url.includes('api.jup.ag'))).toHaveLength(2)
    expect([aaplx, aaplc].map(stockVolume)).toEqual([200_000, 2_600_000])
    vi.advanceTimersByTime(STOCK_VOLUME_MAX_AGE_MS + 1)
    expect([aaplx, aaplc].map(stockVolume)).toEqual([null, null])
  })

  it('leaves a source that keeps failing, and reads the other', async () => {
    lists.stocks = [...STOCKS, ...Array.from({ length: 20 }, (_, i) => ({
      isin: `XX${i}`, ticker: `C${i}`, name: `Coinbase ${i}`,
      versions: [{ issuer: 'coinbase', chainId: 8453, address: `0x${i}`, symbol: `C${i}c`, logo: null, minted: true }],
    }))]
    failing = ['api.dexscreener.com']
    expect(await pass()).toBe(false)
    expect(urls().filter(url => url.includes('dexscreener'))).toHaveLength(STOCK_VOLUME_MAX_FAILURES)
    expect(stockVolume(aaplx)).toBe(200_000)
  })

  it('reads again about hourly, sooner after a pass that left a list out', async () => {
    lists.failed = ['coinbase']
    expect(startStockVolumeRefresh()).toBe(true)
    expect(startStockVolumeRefresh()).toBe(false) // once
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    lists.failed = []
    await vi.advanceTimersByTimeAsync(STOCK_VOLUME_RETRY_MS)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(STOCK_VOLUME_REFRESH_INTERVAL_MS - 10_000)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('reads nothing with the stocks off', () => {
    vi.stubEnv('FEATURE_STOCKS', 'off')
    expect(startStockVolumeRefresh()).toBe(false)
  })
})
