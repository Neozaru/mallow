/** Backed's bTokens in POST /api/stocks (issue #116). No network: the RPC client and fetch are fakes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'
import handler from '@/pages/api/stocks'
import type { StocksResponse } from '@/lib/stocks'
import { BACKED_STOCKS } from './backedStocks'
import { clearBalancesCache } from './balancesCache'
import { resetRateLimits } from './rateLimit'
import { clearStockListCache } from './stockList'
import { resetCoinGecko } from './coingeckoStocks'
import { clearStockPriceCache } from './stockPrices'

const chain = vi.hoisted(() => ({
  balances: {} as Record<string, Record<string, bigint>>, // `<chainId>:<account>` → token → raw, lowercase
  rates: {} as Record<string, bigint>, // wrapper → assets per 1e18 shares
  failing: [] as string[], // `<function>:<token>`
}))

type FakeMulticall = { contracts: { address: string; functionName: string; args?: [string | bigint] }[] }

vi.mock('@/adapters/context/server', () => ({
  getServerClient: (chainId: number) => ({
    multicall: async ({ contracts }: FakeMulticall) => contracts.map(({ address, functionName, args }) => {
      const token = address.toLowerCase()
      if (chain.failing.includes(`${functionName}:${token}`)) return { status: 'failure' }
      if (functionName === 'balanceOf') {
        return { status: 'success', result: chain.balances[`${chainId}:${(args![0] as string).toLowerCase()}`]?.[token] ?? BigInt(0) }
      }
      if (functionName === 'convertToAssets') {
        return { status: 'success', result: (args![0] as bigint) * chain.rates[token] / BigInt('1000000000000000000') }
      }
      return { status: 'failure' } // a bToken has no uiMultiplier
    }),
  }),
}))

// Samples: live answers of 2026-12-29, trimmed.
const BCOIN = '0xbbcb0356bb9e6b3faa5cbf9e5f36185d53403ac9'
const WBCOIN = '0xdec933e2392ad908263e70a386fbf34e703ffe8f'
const WBNVDA = '0x7e8101a1c322d394b3961498c7d40d2dfa94c392'
/** The Aerodrome wbCOIN/USDC pool on Base. */
const POOL = '0x3b2f708ca85ab9ae1529253eaae0ea33a75b6577'
const BASE = 8453
const AVALANCHE = 43114
const QUOTES: Record<string, number | null> = { bCOIN: 96.11, bNVDA: 139.65 }

let failing: string[] = [] // parts of URLs that answer 500
let upcoming: object[] = []
let gecko: object[] = [] // CoinGecko's stocks

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const fetchMock = vi.fn(async (url: string) => {
  if (failing.some(part => url.includes(part))) return json({}, 500)
  const { hostname, pathname } = new URL(url)
  if (hostname === 'api.coingecko.com') return json(gecko)
  if (hostname === 'api.coinbase.com') {
    return json({ tokens: [{ contract_address: '0xb200000000000000000000C2e324d24d7eEcd1fb', symbol: 'AAPLc', name: 'Apple Inc.', isin: 'US0378331005', decimals: 8 }] })
  }
  if (pathname.endsWith('/corporate-actions/upcoming')) return json({ nodes: upcoming })
  const symbol = pathname.match(/\/assets\/(\w+)\/price-data$/)?.[1]
  if (hostname === 'api.xstocks.fi' && symbol) return json({ quote: QUOTES[symbol] ?? null })
  return json({}, 404)
})

async function call(accounts: string[]) {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  const req = { method: 'POST', body: { accounts }, query: {}, headers: {}, socket: { remoteAddress: '1.2.3.4' } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: StocksResponse }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  failing = []
  upcoming = []
  gecko = []
  resetCoinGecko()
  chain.balances = {
    [`${BASE}:${POOL}`]: { [WBCOIN]: BigInt('6580373480710374054') },
    [`${AVALANCHE}:${POOL}`]: { [BCOIN]: BigInt('3053900067008486966') },
  }
  chain.rates = { [WBCOIN]: BigInt('1000000000000000000'), [WBNVDA]: BigInt('1008949763429125545') }
  chain.failing = []
  clearStockListCache()
  clearStockPriceCache()
  clearBalancesCache()
  resetRateLimits()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Backed bTokens list', () => {
  it('has stocks only, each token once per chain', () => {
    const versions = BACKED_STOCKS.flatMap(s => s.versions)
    expect(new Set(versions.map(v => `${v.chainId}:${v.address}`)).size).toBe(versions.length)
    expect(BACKED_STOCKS.map(s => s.versions[0].symbol))
      .toEqual(['bCOIN', 'bTSLA', 'bNVDA', 'bGOOGL', 'bMSFT', 'bMSTR', 'bGME', 'bCSPX', 'bNIU'])
  })
})

describe('POST /api/stocks with bTokens', () => {
  it('values a plain and a wrapped bToken at the issuer quote per share, one row per chain', async () => {
    const answer = await call([POOL])
    expect(answer.body.failures).toEqual({ lists: [], wallets: [], prices: [] })
    const [wrapped, plain] = answer.body.stocks
    expect(wrapped).toMatchObject({
      symbol: 'wbCOIN', issuer: 'backed', chainId: BASE, name: 'Coinbase Global', replacedBy: 'COINx',
      price: 96.11, priceSource: 'issuer', change24h: null,
    })
    expect(wrapped.value).toBeCloseTo(6.580373480710374054 * 96.11, 6) // $632
    expect(plain).toMatchObject({ symbol: 'bCOIN', chainId: AVALANCHE, amount: 3.053900067008487 })
    expect(plain.value).toBeCloseTo(3.053900067008487 * 96.11, 6)
    expect(answer.body.stocks).toHaveLength(2)
  })

  it('converts a wrapped bToken through its contract, never as one share', async () => {
    chain.balances = { [`${BASE}:${POOL}`]: { [WBNVDA]: BigInt('2000000000000000000') } }
    const [row] = (await call([POOL])).body.stocks
    expect(row).toMatchObject({ symbol: 'wbNVDA', replacedBy: 'NVDAx', price: 139.65 })
    expect(row.amount).toBeCloseTo(2.01789952685825109, 12)
    expect(row.value).toBeCloseTo(2.01789952685825109 * 139.65, 6)
  })

  it('names the wallet and chain when the conversion fails, and keeps the rest', async () => {
    chain.failing = [`convertToAssets:${WBCOIN}`]
    const answer = await call([POOL])
    expect(answer.body.failures.wallets).toEqual([{ address: POOL, chainId: BASE }])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['bCOIN'])
  })

  it('gives no price, never 0, when the issuer quote fails or a split of the xStock is close', async () => {
    failing = ['price-data']
    let answer = await call([POOL])
    expect(answer.body.stocks.map(s => [s.symbol, s.price, s.value])).toEqual([['bCOIN', null, null], ['wbCOIN', null, null]])
    expect(answer.body.failures.prices).toEqual(['bCOIN', 'wbCOIN'])

    failing = []
    upcoming = [{ caType: 'ForwardSplit', affectedTokens: [{ xstockSymbol: 'COINx', effectiveTimeUtc: new Date().toISOString() }] }]
    clearStockPriceCache()
    answer = await call([POOL])
    expect(answer.body.stocks.map(s => s.price)).toEqual([null, null])
  })

  it('still reads bTokens when the Coinbase list fails', async () => {
    failing = ['api.coinbase.com']
    const answer = await call([POOL])
    expect(answer.body.failures.lists).toEqual(['coinbase'])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['wbCOIN', 'bCOIN'])
  })
})

describe('the backup price of a bToken (ADR 0026)', () => {
  const geckoStock = (symbol: string, name: string, price: number) => ({
    symbol, name, asset_type: 'stock',
    tokenized_market_data: { current_price: price, price_change_percentage_24h: -2, last_updated: new Date().toISOString() },
  })

  it('values a bToken the issuer has no quote for, plain and wrapped, in shares', async () => {
    gecko = [geckoStock('nvda', 'Nvidia', 135)]
    chain.balances = { [`${BASE}:${POOL}`]: { [WBNVDA]: BigInt('2000000000000000000') } }
    delete QUOTES.bNVDA
    try {
      const answer = await call([POOL])
      const [row] = answer.body.stocks
      expect(row).toMatchObject({ symbol: 'wbNVDA', price: 135, priceSource: 'coingecko', change24h: -0.02, changeFromBackup: true })
      expect(row.value).toBeCloseTo(2.01789952685825109 * 135, 6) // convertToAssets, once
      expect(answer.body.failures.prices).toEqual([])
    } finally {
      QUOTES.bNVDA = 139.65
    }
  })

  it('gives CoinGecko\'s change, marked, while the price stays the issuer\'s', async () => {
    gecko = [geckoStock('coin', 'Coinbase', 94)]
    const answer = await call([POOL])
    expect(answer.body.stocks.map(s => [s.symbol, s.price, s.priceSource, s.change24h, s.changeFromBackup])).toEqual([
      ['wbCOIN', 96.11, 'issuer', -0.02, true], ['bCOIN', 96.11, 'issuer', -0.02, true],
    ])
  })

  it('gives no backup close to a split of the xStock', async () => {
    gecko = [geckoStock('coin', 'Coinbase', 94)]
    upcoming = [{ caType: 'ForwardSplit', affectedTokens: [{ xstockSymbol: 'COINx', effectiveTimeUtc: new Date().toISOString() }] }]
    const answer = await call([POOL])
    expect(answer.body.stocks.map(s => [s.price, s.change24h])).toEqual([[null, null], [null, null]])
  })
})
