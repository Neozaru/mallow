import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { solanaAddress } from '@/lib/solana'
import { formatVolume, type StockToken } from '@/lib/stocks'
import { SHORT_CACHE_TTL_MS, STOCK_VOLUME_CACHE_TTL_MS, STOCK_VOLUME_MAX_AGE_MS, STOCK_VOLUME_WAIT_MS } from './limits'
import {
  clearStockVolumeCache, dexScreenerVolume, getStockVolumes, jupiterVolume, stockVolumeReadsDone, type SolanaToken,
} from './stockVolumes'

const AAPLX = solanaAddress('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp')
const WMSX = solanaAddress('Xs6debZjNw2y4JX8ryFWUhZgXCSjfbWdWe9r72jNjU1')
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb'
const aaplx: StockToken = { chainId: 'solana', address: AAPLX }
const wmsx: StockToken = { chainId: 'solana', address: WMSX }
const aaplc: StockToken = { chainId: 8453, address: AAPLC }
const NOW = Date.parse('2027-01-02T07:45:00Z')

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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset().mockImplementation(answerFetch)
  failing = []
  clearStockVolumeCache()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('24h volume of a stock token (issue #173)', () => {
  it('adds Jupiter\'s buys and sells, and every pool of the token', async () => {
    expect(jupiterVolume(TOKENS[0])).toBe(200_000)
    expect(dexScreenerVolume(POOLS, AAPLC)).toBe(2_600_000)
    expect(await getStockVolumes([aaplx, aaplc, wmsx])).toEqual([200_000, 2_600_000, null])
    expect(urls()).toEqual([
      `https://api.jup.ag/tokens/v2/search?query=${AAPLX},${WMSX}`,
      `https://api.dexscreener.com/token-pairs/v1/base/${AAPLC}`,
    ])
  })

  it('reads the next rows in the same Jupiter call, without waiting for their own', async () => {
    expect(await getStockVolumes([aaplx], [aaplx, wmsx] as SolanaToken[])).toEqual([200_000])
    expect(await getStockVolumes([wmsx])).toEqual([null])
    expect(urls()).toEqual([`https://api.jup.ag/tokens/v2/search?query=${AAPLX},${WMSX}`])
  })

  it('still waits for a next row\'s own read when the call that took it along failed', async () => {
    failing = ['api.jup.ag']
    await getStockVolumes([wmsx], [aaplx] as SolanaToken[])
    failing = []
    expect(await getStockVolumes([aaplx])).toEqual([200_000])
  })

  it('is unknown, never 0, when nothing was traded or said', () => {
    expect(jupiterVolume(undefined)).toBeNull()
    expect(jupiterVolume({ stats24h: { buyVolume: 0, sellVolume: 0 } })).toBeNull()
    expect(dexScreenerVolume([], AAPLC)).toBeNull()
    expect(dexScreenerVolume([pool(AAPLC, '0xusdc')], AAPLC)).toBeNull()
  })

  it('keeps it 5 minutes, then serves it while read again', async () => {
    await getStockVolumes([aaplx])
    await getStockVolumes([aaplx])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(STOCK_VOLUME_CACHE_TTL_MS)
    fetchMock.mockImplementation(() => new Promise<Response>(() => {}))
    expect(await getStockVolumes([aaplx])).toEqual([200_000]) // at once: the source never answers
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps the saved one when a read fails, for an hour at most', async () => {
    await getStockVolumes([aaplx, aaplc])
    failing = ['api.jup.ag', 'api.dexscreener.com']
    for (const wait of [STOCK_VOLUME_CACHE_TTL_MS, SHORT_CACHE_TTL_MS]) {
      vi.advanceTimersByTime(wait)
      expect(await getStockVolumes([aaplx, aaplc])).toEqual([200_000, 2_600_000])
      await stockVolumeReadsDone()
    }
    vi.advanceTimersByTime(STOCK_VOLUME_MAX_AGE_MS)
    expect(await getStockVolumes([aaplx, aaplc])).toEqual([null, null])
  })

  it('does not ask a failed source again for 10 s', async () => {
    failing = ['api.jup.ag']
    expect(await getStockVolumes([aaplx])).toEqual([null])
    expect(await getStockVolumes([aaplx])).toEqual([null])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    failing = []
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS)
    await getStockVolumes([aaplx]) // served as unknown, read behind
    await stockVolumeReadsDone()
    expect(await getStockVolumes([aaplx])).toEqual([200_000])
  })

  it('stops waiting for a source that does not answer, and asks it once', async () => {
    let answer = () => {}
    const held = new Promise<void>(resolve => { answer = resolve })
    fetchMock.mockImplementation(async url => { await held; return answerFetch(url) })
    expect(await Promise.all([getStockVolumes([aaplx]), getStockVolumes([aaplx])])).toEqual([[null], [null]])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    answer()
    await stockVolumeReadsDone()
    expect(await getStockVolumes([aaplx])).toEqual([200_000])
  })

  it('does not hold an answer for a source that is slow, until it is quick again', async () => {
    vi.useRealTimers() // only Date is faked until now, and asking again doesn't add setTimeout
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    let answer = () => {}
    const held = new Promise<void>(resolve => { answer = resolve })
    fetchMock.mockImplementation(async url => { await held; return answerFetch(url) })
    const first = getStockVolumes([aaplx])
    await vi.advanceTimersByTimeAsync(STOCK_VOLUME_WAIT_MS)
    expect(await first).toEqual([null])
    // Never read either, and answered with no time passing: nothing is waited for.
    let next: (number | null)[] | undefined
    void getStockVolumes([wmsx]).then(volumes => { next = volumes })
    await vi.advanceTimersByTimeAsync(0)
    expect(next).toEqual([null])
    answer() // wmsx's call was quick: Jupiter is waited for again
    await stockVolumeReadsDone()
    await vi.advanceTimersByTimeAsync(STOCK_VOLUME_MAX_AGE_MS)
    fetchMock.mockImplementation(answerFetch)
    expect(await getStockVolumes([aaplx])).toEqual([200_000])
  })

  it('is written short, and "—" when unknown', () => {
    expect([1_913_844, 42_000, 895_707, 12.4, 0.2, null, 0].map(formatVolume))
      .toEqual(['$1.9M', '$42K', '$896K', '$12', '<$1', '—', '—'])
  })
})
