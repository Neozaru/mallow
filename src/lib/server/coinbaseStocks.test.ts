/** Coinbase's stocks on Base in the stock routes (ADR 0019). No network: the RPC client and fetch are fakes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextApiRequest, NextApiResponse } from 'next'
import handler from '@/pages/api/stocks'
import listHandler from '@/pages/api/stocks/list'
import pricesHandler from '@/pages/api/stocks/prices'
import { solanaAddress } from '@/lib/solana'
import type { StockListResponse, StockPricesResponse, StocksResponse } from '@/lib/stocks'
import { clearBalancesCache } from './balancesCache'
import { SHORT_CACHE_TTL_MS } from './limits'
import { resetRateLimits } from './rateLimit'
import { clearSolanaBalancesCache } from './solanaBalancesCache'
import { clearStockListCache, fetchCoinbaseStockList } from './stockList'
import { resetCoinGecko } from './coingeckoStocks'
import { clearStockPriceCache, defiLlamaPrice, dexScreenerPrice, stockPriceReadsDone } from './stockPrices'
import { clearStockVolumeCache } from './stockVolumes'

const chain = vi.hoisted(() => ({
  balances: {} as Record<string, Record<string, bigint>>, // account → token → raw, lowercase
  multipliers: {} as Record<string, bigint>,
  failing: [] as string[], // `<function>:<token>`, or an account
  calls: [] as string[],
  maxBalanceBatch: Infinity, // bytes: a provider refusing larger eth_calls
}))

type FakeMulticall = { batchSize: number; contracts: { address: string; functionName: string; args?: string[] }[] }

vi.mock('@/adapters/context/server', () => ({
  getServerClient: (chainId: number) => ({
    multicall: async ({ batchSize, contracts }: FakeMulticall) => {
      if (chainId === 8453) chain.calls.push(contracts[0].functionName) // the other chains only have bTokens
      if (contracts[0].functionName === 'balanceOf' && batchSize > chain.maxBalanceBatch) {
        return contracts.map(() => ({ status: 'failure' }))
      }
      return contracts.map(({ address, functionName, args }) => {
        const token = address.toLowerCase()
        const account = args?.[0].toLowerCase()
        if (chain.failing.includes(`${functionName}:${token}`) || (account && chain.failing.includes(account))) {
          return { status: 'failure' }
        }
        const result = functionName === 'balanceOf' ? chain.balances[account!]?.[token] ?? BigInt(0) : chain.multipliers[token]
        return { status: 'success', result }
      })
    },
  }),
}))

// Samples: live answers of 2026-12-29 (ADR 0019), trimmed.
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb'
const SNDKC = '0xb200000000000000000000397293Cb8cda9a10c5'
const AAPLX = solanaAddress('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp')
const AAPL_POOL = '0xF5FCB9CDAFcE67d50AfEf298F88E709d2B946BA6'
const SNDK_POOL = '0x2836e062a3fe75943a7F4A552E2365b98E414E75'
const SOLANA_WALLET = solanaAddress('11111111111111111111111111111112')
const NOW = Date.parse('2026-12-29T08:00:00Z')

const LOGO = 'https://api.coinbase.com/v1/tokenized-stocks/images/AAPLc.png'
const token = (symbol: string, name: string, isin: string, address: string, icon_url?: unknown) =>
  ({ contract_address: address, symbol, name, isin, decimals: 8, icon_url, first_mint_date: '2026-08-12T12:54:19Z' })
/** Listed, never minted: no `first_mint_date`. */
const NEVER_MINTED = '0xb200000000000000000000000000000000000001'
const PAGES: { tokens: object[]; next_page_token?: string }[] = [
  { tokens: [token('AAPLc', 'Apple Inc.', 'US0378331005', AAPLC, LOGO)], next_page_token: 'next+page' },
  {
    tokens: [
      token('SNDKc', 'Sandisk Corporation', 'US80004C2008', SNDKC, 'https://example.com/SNDKc.png'),
      { contract_address: NEVER_MINTED, symbol: 'NEWc', name: 'New Inc.', isin: 'US0000000001', decimals: 8 },
    ],
  },
]

const id = (address: string) => `base:${address}`
let llama: Record<string, object>
let changes: Record<string, number>
let pairs: object[]
let gecko: object[] // CoinGecko's stocks, per share
const geckoStock = (symbol: string, name: string, price: number, percent: number) => ({
  symbol, name, asset_type: 'stock',
  tokenized_market_data: { current_price: price, price_change_percentage_24h: percent, last_updated: new Date().toISOString() },
})
let failing: string[] = [] // parts of URLs that answer 500

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
  if (failing.some(part => url.includes(part))) return json({}, 500)
  if (init?.body) { // Solana RPC
    const { params: [, { programId }] } = JSON.parse(init.body)
    const info = { mint: AAPLX, tokenAmount: { amount: '10000000000', decimals: 8, uiAmountString: '100.38' } }
    return json({ result: { value: programId.startsWith('Tokenz') ? [{ account: { data: { parsed: { info } } } }] : [] } })
  }
  const { hostname, pathname, searchParams } = new URL(url)
  if (hostname === 'api.coingecko.com') return json(gecko)
  if (pathname.endsWith('/corporate-actions/upcoming')) return json({ nodes: [] })
  if (pathname.endsWith('/price-data')) return json({ quote: null })
  if (hostname === 'api.coinbase.com') return json(PAGES[searchParams.get('page_token') ? 1 : 0])
  if (hostname === 'coins.llama.fi') {
    const asked = pathname.split('/').pop()!.split(',')
    const source: Record<string, unknown> = pathname.startsWith('/percentage') ? changes : llama
    return json({ coins: Object.fromEntries(asked.filter(a => a in source).map(a => [a, source[a]])) })
  }
  if (pathname.startsWith('/token-pairs/')) {
    const address = pathname.split('/').pop()!
    return json(address === AAPLC ? [1_900_000, 600_000].map(h24 => ({ baseToken: { address }, volume: { h24 } })) : [])
  }
  if (hostname === 'api.dexscreener.com') return json(pairs)
  if (pathname.startsWith('/tokens/v2/')) return json([{ id: AAPLX, stats24h: { buyVolume: 90_000, sellVolume: 110_000 } }])
  if (hostname === 'api.jup.ag') return json({ [AAPLX]: { usdPrice: 343.71, priceChange24h: -0.31, liquidity: 500_000 } })
  return json({
    nodes: [{
      name: 'Apple xStock', symbol: 'AAPLx', underlying: { symbol: 'AAPL', isin: 'US0378331005' },
      deployments: [{ network: 'Solana', address: AAPLX }],
    }],
    page: { hasNextPage: false },
  })
})

const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => url.includes(part)).length

const llamaEntry = (price: number, more: object = {}) =>
  ({ price, decimals: 8, confidence: 0.99, timestamp: NOW / 1000 - 60, ...more })
const pair = (address: string, priceUsd: string, usd: number, h24?: number) =>
  ({ baseToken: { address }, priceUsd, liquidity: { usd }, priceChange: { h24 } })

async function call(accounts: string[], query: Record<string, string> = {}) {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (body: unknown) => { res.body = body; return res }
  const req = { method: 'POST', body: { accounts }, query, headers: {}, socket: { remoteAddress: '1.2.3.4' } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: StocksResponse }
}
/** Named once, whatever the chains that failed. */
const failedWallets = (answer: { body: StocksResponse }) => [...new Set(answer.body.failures.wallets.map(w => w.address))]
const row = (answer: { body: StocksResponse }, symbol: string) => answer.body.stocks.find(s => s.symbol === symbol)!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockClear()
  failing = []
  llama = { [id(AAPLC)]: llamaEntry(344.0435), [id(SNDKC)]: llamaEntry(705.2109) }
  changes = { [id(AAPLC)]: -0.79, [id(SNDKC)]: 6 }
  pairs = [pair(AAPLC, '344.019', 279_544, -0.91), pair(SNDKC, '705.42', 1_393_719, 6.14)]
  chain.balances = {
    [AAPL_POOL.toLowerCase()]: { [AAPLC.toLowerCase()]: BigInt('35019215597') },
    [SNDK_POOL.toLowerCase()]: { [SNDKC.toLowerCase()]: BigInt('112590903526') },
  }
  chain.multipliers = { [AAPLC.toLowerCase()]: BigInt('1000500389301980219'), [SNDKC.toLowerCase()]: BigInt('8000000000000000000') }
  chain.failing = []
  chain.calls = []
  chain.maxBalanceBatch = Infinity
  gecko = []
  resetCoinGecko()
  clearStockListCache()
  clearStockPriceCache()
  clearStockVolumeCache()
  clearBalancesCache()
  clearSolanaBalancesCache()
  resetRateLimits()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Coinbase stock list', () => {
  it('reads every page, and keeps a logo only from api.coinbase.com', async () => {
    const list = await fetchCoinbaseStockList()
    expect(list[0]).toEqual({
      isin: 'US0378331005', ticker: 'AAPL', name: 'Apple Inc.',
      versions: [{
        issuer: 'coinbase', chainId: 8453, address: AAPLC, decimals: 8, shares: 'erc8056', symbol: 'AAPLc', logo: LOGO, minted: true,
      }],
    })
    expect(list[1].versions[0].logo).toBeNull()
    expect(list[2].versions[0]).toMatchObject({ symbol: 'NEWc', minted: false })
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.coinbase.com/v1/tokenized-stocks?page_token=next%2Bpage')
  })

  it('fails on a missing page, never a short list', async () => {
    failing = ['page_token']
    await expect(fetchCoinbaseStockList()).rejects.toThrow('HTTP 500')
    fetchMock.mockImplementationOnce(async () => json({ tokens: [] }))
    await expect(fetchCoinbaseStockList()).rejects.toThrow('no token')
  })
})

describe('Coinbase price rules', () => {
  it('takes DefiLlama only when sure, fresh and of the same decimals', () => {
    expect(defiLlamaPrice(llamaEntry(10), 8, NOW)).toBe(10)
    expect(defiLlamaPrice(llamaEntry(10, { confidence: 0.8 }), 8, NOW)).toBe(10)
    expect(defiLlamaPrice(llamaEntry(10, { confidence: 0.79 }), 8, NOW)).toBeNull()
    expect(defiLlamaPrice(llamaEntry(10, { decimals: 18 }), 8, NOW)).toBeNull()
    expect(defiLlamaPrice(llamaEntry(10, { timestamp: NOW / 1000 - 86_400 }), 8, NOW)).toBeNull()
    expect(defiLlamaPrice(llamaEntry(0), 8, NOW)).toBeNull()
    expect(defiLlamaPrice(undefined, 8, NOW)).toBeNull()
  })

  it('takes the deepest DexScreener pool of $1,000 or more where the stock is the base token', () => {
    const found = dexScreenerPrice([
      pair(AAPLC, '300', 5_000, 1), pair(AAPLC.toLowerCase(), '344', 20_000, -2), pair(SNDKC, '700', 1_000_000, 3),
    ], AAPLC)
    expect(found).toEqual({ price: 344, priceSource: 'dexscreener', change24h: -0.02 })
    // A $12 pool says anything.
    expect(dexScreenerPrice([pair(AAPLC, '4288', 12)], AAPLC)).toBeNull()
    expect(dexScreenerPrice([pair(AAPLC, '344', 20_000, 0)], AAPLC)?.change24h).toBeNull()
    expect(dexScreenerPrice([pair(AAPLC, '344', 20_000)], AAPLC)?.change24h).toBeNull()
  })
})

describe('POST /api/stocks with EVM wallets', () => {
  it('counts the multiplier once: tokens × price per token, shown per share', async () => {
    const answer = await call([SNDK_POOL])
    expect(answer.body.failures).toEqual({ lists: [], wallets: [], prices: [] })
    const sndk = row(answer, 'SNDKc')
    expect(sndk).toMatchObject({ issuer: 'coinbase', chainId: 8453, name: 'Sandisk Corporation', priceSource: 'defillama' })
    expect(sndk.amount).toBe(9007.27228208) // shares, as balanceOfUI
    expect(sndk.value).toBeCloseTo(794_003, 0) // 1125.90903526 tokens × 705.2109, not ×8 again
    expect(sndk.price).toBeCloseTo(88.15, 2)
    expect(sndk.change24h).toBeCloseTo(0.06, 6)
    expect(sndk.changeFromBackup).toBeUndefined() // its own change
    expect(calls('api.coingecko.com')).toBe(0) // nothing lacks
  })

  it('sums the wallets, one row per token, with both issuers of a stock told apart', async () => {
    chain.balances[SNDK_POOL.toLowerCase()][AAPLC.toLowerCase()] = BigInt('100000000')
    const answer = await call([AAPL_POOL, SNDK_POOL, AAPL_POOL.toLowerCase(), SOLANA_WALLET])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['SNDKc', 'AAPLc', 'AAPLx'])
    expect(row(answer, 'AAPLc').amount).toBeCloseTo(351.19215597 * 1.000500389301980219, 6)
    // Who holds each: a wallet sent twice is there once, as last written.
    expect(row(answer, 'AAPLc').holders).toEqual([AAPL_POOL.toLowerCase(), SNDK_POOL])
    expect(row(answer, 'SNDKc').holders).toEqual([SNDK_POOL])
    expect(row(answer, 'AAPLx').holders).toEqual([SOLANA_WALLET])
    // Merged by ISIN: the xStocks list names both.
    expect(row(answer, 'AAPLc').name).toBe('Apple')
    expect(row(answer, 'AAPLx')).toMatchObject({ name: 'Apple', issuer: 'xstocks', amount: 100.38 })
    expect(row(answer, 'AAPLx').value).toBeCloseTo(100.38 * 343.71, 6)
  })

  it('shows the other issuer when one list cannot be read', async () => {
    failing = ['api.coinbase.com']
    let answer = await call([AAPL_POOL, SOLANA_WALLET])
    expect(answer.body.failures.lists).toEqual(['coinbase'])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLx'])

    clearStockListCache()
    failing = ['api.xstocks.fi']
    answer = await call([AAPL_POOL, SOLANA_WALLET])
    expect(answer.body.failures.lists).toEqual(['xstocks'])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLc'])
  })

  it('names a wallet with a failed balance or multiplier, and never shows 0 for it', async () => {
    chain.failing = [SNDK_POOL.toLowerCase()]
    let answer = await call([AAPL_POOL, SNDK_POOL])
    expect(failedWallets(answer)).toEqual([SNDK_POOL])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLc'])

    clearBalancesCache()
    chain.failing = [`balanceOf:${SNDKC.toLowerCase()}`]
    answer = await call([AAPL_POOL])
    expect(failedWallets(answer)).toEqual([AAPL_POOL])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLc'])

    clearBalancesCache()
    chain.failing = [`uiMultiplier:${SNDKC.toLowerCase()}`]
    answer = await call([AAPL_POOL, SNDK_POOL])
    expect(failedWallets(answer)).toEqual([SNDK_POOL])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLc'])
  })

  it('reads the balances again in small calls when the provider refuses the large ones', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    chain.maxBalanceBatch = 512
    const answer = await call([SNDK_POOL])
    expect(answer.body.failures.wallets).toEqual([])
    expect(row(answer, 'SNDKc').amount).toBe(9007.27228208)
    expect(chain.calls).toEqual(['balanceOf', 'balanceOf', 'uiMultiplier'])
  })

  it('asks no multiplier for a wallet that holds nothing, and caches the balances', async () => {
    const answer = await call(['0x0000000000000000000000000000000000000001'])
    expect(answer.body.stocks).toEqual([])
    await call(['0x0000000000000000000000000000000000000001'])
    expect(chain.calls).toEqual(['balanceOf'])
    expect(calls('coins.llama.fi')).toBe(0)
  })

  it('falls back to DexScreener, and tries DefiLlama again soon', async () => {
    failing = ['coins.llama.fi/prices']
    let answer = await call([AAPL_POOL])
    expect(row(answer, 'AAPLc')).toMatchObject({ priceSource: 'dexscreener', change24h: -0.0091 })
    expect(answer.body.failures.prices).toEqual([])
    failing = []
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS + 1)
    await call([AAPL_POOL]) // the saved price at once, DefiLlama behind it
    await stockPriceReadsDone()
    answer = await call([AAPL_POOL])
    expect(row(answer, 'AAPLc').priceSource).toBe('defillama')
    await call([AAPL_POOL])
    await stockPriceReadsDone()
    expect(calls('/prices/current')).toBe(2) // the failed one, then one for 60 s
  })

  it('keeps its price, and takes CoinGecko\'s change, when its own cannot be read or is exactly 0 (ADR 0026)', async () => {
    gecko = [geckoStock('aapl', 'Apple', 340, -0.31)]
    const borrowed = { priceSource: 'defillama', change24h: -0.0031, changeFromBackup: true }
    failing = ['/percentage']
    let answer = await call([AAPL_POOL])
    expect(row(answer, 'AAPLc')).toMatchObject(borrowed)
    expect(row(answer, 'AAPLc').price).toBeCloseTo(343.87, 2) // the token's own price, not CoinGecko's
    failing = []
    changes[id(AAPLC)] = 0
    answer = await call([AAPL_POOL], { force: '1' })
    expect(row(answer, 'AAPLc')).toMatchObject(borrowed)
  })

  it('shows no change, and no warning, when CoinGecko cannot be read either', async () => {
    delete changes[id(AAPLC)]
    failing = ['api.coingecko.com']
    const answer = await call([AAPL_POOL])
    expect(row(answer, 'AAPLc')).toMatchObject({ priceSource: 'defillama', change24h: null })
    expect(row(answer, 'AAPLc').changeFromBackup).toBeUndefined()
    expect(answer.body.failures).toEqual({ lists: [], wallets: [], prices: [] })
  })

  it('takes the backup price per share: shares × price, the multiplier counted once', async () => {
    llama = {}
    pairs = []
    gecko = [geckoStock('sndk', 'SanDisk', 88, 6)]
    const answer = await call([SNDK_POOL])
    const sndk = row(answer, 'SNDKc')
    expect(sndk).toMatchObject({ price: 88, priceSource: 'coingecko', change24h: 0.06, changeFromBackup: true })
    expect(sndk.value).toBeCloseTo(9007.27228208 * 88, 6) // not × 8 again
    expect(answer.body.failures.prices).toEqual([])
  })

  it('gives no price, never 0, when no source has one', async () => {
    llama = {}
    pairs = []
    const answer = await call([AAPL_POOL])
    expect(row(answer, 'AAPLc')).toMatchObject({ price: null, value: null, priceSource: null })
    expect(row(answer, 'AAPLc').amount).toBeCloseTo(350.36738837, 6)
    expect(answer.body.failures.prices).toEqual(['AAPLc'])
  })

  it('takes no backup while the xStocks list, which says where to check splits, was never read (ADR 0026)', async () => {
    failing = ['/assets?page=']
    llama = {}
    pairs = []
    gecko = [geckoStock('sndk', 'SanDisk', 88, 6)]
    expect(row(await call([SNDK_POOL]), 'SNDKc')).toMatchObject({ price: null, priceSource: null })
    expect((await getPrices([onBase(SNDKC)])).body.prices[`8453:${SNDKC}`].price).toBeNull()
  })
})

async function callRoute<T>(route: typeof listHandler, method: string, body?: unknown) {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (answer: unknown) => { res.body = answer; return res }
  const req = { method, body, query: {}, headers: {}, socket: { remoteAddress: '1.2.3.4' } }
  await route(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: T }
}
const getList = () => callRoute<StockListResponse>(listHandler, 'GET')
const onBase = (address: string) => ({ chainId: 8453, address })
const onSolana = { chainId: 'solana', address: AAPLX }
const getPrices = (tokens: object[]) => callRoute<StockPricesResponse>(pricesHandler, 'POST', { tokens })

describe('Explore with Coinbase stocks', () => {
  it('lists the minted tokens, each right after the xStock of the same share, then the others', async () => {
    const answer = await getList()
    expect(answer.body.failed).toEqual([])
    expect(answer.body.stocks.map(s => [s.symbol, s.name, s.issuer])).toEqual([
      ['AAPLx', 'Apple', 'xstocks'], ['AAPLc', 'Apple', 'coinbase'], ['SNDKc', 'Sandisk Corporation', 'coinbase'],
    ])
    expect(answer.body.stocks[1]).toEqual(
      { issuer: 'coinbase', chainId: 8453, address: AAPLC, symbol: 'AAPLc', name: 'Apple', ticker: 'AAPL', logo: LOGO })
  })

  it('shows one issuer when the other\'s list cannot be read, and names it', async () => {
    failing = ['api.coinbase.com']
    let answer = await getList()
    expect(answer.body).toMatchObject({ failed: ['coinbase'], stocks: [{ symbol: 'AAPLx' }] })

    clearStockListCache()
    failing = ['api.xstocks.fi']
    answer = await getList()
    expect(answer.body.failed).toEqual(['xstocks'])
    expect(answer.body.stocks.map(s => s.symbol)).toEqual(['AAPLc', 'SNDKc'])
  })

  it('names Coinbase when its list has no minted token: a changed answer, not "no stock"', async () => {
    const coinbasePages = PAGES.splice(0)
    PAGES.push({ tokens: [{ contract_address: NEVER_MINTED, symbol: 'NEWc', name: 'New', isin: 'US0000000001', decimals: 8 }] })
    const answer = await getList()
    PAGES.splice(0, 1, ...coinbasePages)
    expect(answer.body).toMatchObject({ failed: ['coinbase'], stocks: [{ symbol: 'AAPLx' }] })
  })

  it('prices a Base token per share: the price of a token / its multiplier', async () => {
    const answer = await getPrices([onBase(SNDKC), onSolana, onBase(AAPLC)])
    expect(answer.statusCode).toBe(200)
    expect(answer.body.failed).toEqual([])
    expect(answer.body.prices[`8453:${SNDKC}`]).toEqual({ price: 705.2109 / 8, priceSource: 'defillama', change24h: 0.06 })
    expect(answer.body.prices[`8453:${AAPLC}`].price).toBeCloseTo(343.87, 2)
    expect(answer.body.prices[`solana:${AAPLX}`]).toMatchObject({ price: 343.71, priceSource: 'jupiter' })
    expect(chain.calls).toEqual(['uiMultiplier']) // one multicall, no balance
  })

  it('gives each token\'s own 24h volume, not the share\'s, and leaves out the unknown ones', async () => {
    const answer = await getPrices([onBase(SNDKC), onSolana, onBase(AAPLC)])
    // AAPLx and AAPLc are the same share.
    expect(answer.body.volumes).toEqual({ [`solana:${AAPLX}`]: 200_000, [`8453:${AAPLC}`]: 2_500_000 })
  })

  it('keeps every price, and warns of nothing, when no volume can be read', async () => {
    failing = ['/token-pairs/', '/tokens/v2/']
    const answer = await getPrices([onSolana, onBase(AAPLC)])
    expect(answer.body).toMatchObject({ failed: [], volumes: {} })
    expect(answer.body.prices[`solana:${AAPLX}`].price).toBe(343.71)
    expect(answer.body.prices[`8453:${AAPLC}`].price).toBeCloseTo(343.87, 2)
  })

  it('gives Base tokens without a change CoinGecko\'s, in one call', async () => {
    delete changes[id(AAPLC)]
    delete changes[id(SNDKC)]
    gecko = [geckoStock('aapl', 'Apple', 340, -0.31)]
    const answer = await getPrices([onBase(AAPLC), onBase(SNDKC)])
    expect(answer.body.prices[`8453:${AAPLC}`]).toMatchObject({ priceSource: 'defillama', change24h: -0.0031, changeFromBackup: true })
    // CoinGecko has no stock of this ticker.
    expect(answer.body.prices[`8453:${SNDKC}`]).toEqual({ price: 705.2109 / 8, priceSource: 'defillama', change24h: null })
    expect(calls('api.coingecko.com')).toBe(1)
  })

  it('takes the backup, per share, for a Base token whose multiplier cannot be read', async () => {
    chain.failing = [`uiMultiplier:${SNDKC.toLowerCase()}`]
    gecko = [geckoStock('sndk', 'SanDisk', 88, 6)]
    const answer = await getPrices([onBase(SNDKC)])
    expect(answer.body).toMatchObject({ failed: [], prices: { [`8453:${SNDKC}`]: { price: 88, priceSource: 'coingecko' } } })
  })

  it('gives no price for a Base token whose multiplier cannot be read, and leaves the xStock as it is', async () => {
    chain.failing = [`uiMultiplier:${SNDKC.toLowerCase()}`]
    const answer = await getPrices([onBase(SNDKC), onBase(AAPLC), onSolana])
    expect(answer.body.failed).toEqual([`8453:${SNDKC}`])
    expect(answer.body.prices[`8453:${SNDKC}`]).toEqual({ price: null, priceSource: null, change24h: null })
    expect(answer.body.prices[`8453:${AAPLC}`].priceSource).toBe('defillama')
    expect(answer.body.prices[`solana:${AAPLX}`].priceSource).toBe('jupiter')
  })

  it('tells a price that a failed read hid from a stock that has none', async () => {
    llama = {}
    pairs = []
    let answer = await getPrices([onBase(AAPLC)])
    expect(answer.body).toMatchObject({ failed: [], prices: { [`8453:${AAPLC}`]: { price: null } } })
    expect(chain.calls).toEqual([]) // no price: no multiplier to read

    clearStockPriceCache()
    failing = ['coins.llama.fi', 'api.dexscreener.com']
    answer = await getPrices([onBase(AAPLC)])
    expect(answer.body.failed).toEqual([`8453:${AAPLC}`])
  })

  it('prices the other issuer when one list was never read', async () => {
    failing = ['api.coinbase.com']
    const answer = await getPrices([onSolana, onBase(AAPLC)])
    expect(answer.statusCode).toBe(200)
    expect(answer.body.failed).toEqual([`8453:${AAPLC}`])
    expect(answer.body.prices[`solana:${AAPLX}`].price).toBe(343.71)
    expect((await getPrices([onBase(AAPLC)])).statusCode).toBe(502)
  })
})
