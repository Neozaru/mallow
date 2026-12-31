/**
 * USD price of a tokenized stock and its 24h change. Server only, read-only, no source needs a key.
 *
 * xStocks (ADR 0017): **per share**. Jupiter Price v3 (https://developers.jup.ag/docs/price), else the issuer's quote
 * (https://docs.xstocks.fi/apis/openapi). A DEX pool price is per raw token: never use one for them, their amount
 * (`uiAmount`) already includes the multiplier.
 *
 * Backed bTokens (issue #116): **per share**, the issuer's quote only, the same as for the xStock of the same share. A
 * bToken's balance is already in shares, and a wrapped one is converted to them.
 *
 * Coinbase (ADR 0019): **per token**, so it is multiplied by tokens, never by shares. DefiLlama coins
 * (https://api-docs.defillama.com/llms.txt), else DexScreener (https://docs.dexscreener.com/api/reference).
 *
 * A bToken or a Coinbase token without a 24h change takes the one of the xStock of the same share (ADR 0025): the
 * routes ask for it here (`changeOnly`) and apply it, so a cached price stays its source's own.
 */
import { LRUCache } from 'lru-cache'
import { base } from 'viem/chains'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import type { BackedStockVersion, Quote, StockPrice } from '@/lib/stocks'
import {
  SHORT_CACHE_TTL_MS, STOCK_PRICE_CACHE_MAX_ENTRIES, STOCK_PRICE_CACHE_TTL_MS, STOCK_SOURCE_TIMEOUT_MS,
} from './limits'

export const JUPITER_PRICE_URL = 'https://api.jup.ag/price/v3'
/** Mints per Jupiter call. */
const JUPITER_BATCH = 50
/** Below it, the market is too thin for Jupiter's price to mean anything. */
const MIN_LIQUIDITY_USD = 1_000
/** Whether Jupiter's 24h change is per share or per raw token isn't known: hidden while it spans a multiplier change. */
const CHANGE_HIDDEN_AFTER_MULTIPLIER_MS = 25 * 3_600_000
/** The share can split before the token's multiplier moves: no issuer quote this close to a split. */
const SPLIT_WINDOW_MS = 2 * 86_400_000
const SPLIT_TYPES = ['ForwardSplit', 'ReverseSplit', 'UnitSplit']
/** Issuer quotes are one call per token: at most this many tokens at a time. */
const ISSUER_CONCURRENCY = 10

export const NO_PRICE: StockPrice = { price: null, priceSource: null, change24h: null }

const isPrice = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

export type JupiterEntry = {
  usdPrice?: unknown;
  priceChange24h?: unknown; // percent
  liquidity?: unknown; // USD
  scaledUiConfig?: { newMultiplierEffectiveAt?: unknown };
}

/** Jupiter's answer for one mint, or null when it has no price we can use. */
export function jupiterPrice(entry: JupiterEntry | undefined, now = Date.now()): StockPrice | null {
  if (!entry || !isPrice(entry.usdPrice)) return null
  if (typeof entry.liquidity !== 'number' || !(entry.liquidity >= MIN_LIQUIDITY_USD)) return null
  const effectiveAt = Date.parse(String(entry.scaledUiConfig?.newMultiplierEffectiveAt))
  const sinceMultiplier = now - effectiveAt // NaN without a date
  const hidden = sinceMultiplier >= 0 && sinceMultiplier < CHANGE_HIDDEN_AFTER_MULTIPLIER_MS
  const percent = entry.priceChange24h
  const change = !hidden && typeof percent === 'number' && Number.isFinite(percent) && percent > -100 ? percent / 100 : null
  return { price: entry.usdPrice, priceSource: 'jupiter', change24h: change }
}

/** One call, at most JUPITER_BATCH mints. A mint without a reliable price is absent. */
export async function fetchJupiterPrices(mints: string[]): Promise<Record<string, JupiterEntry>> {
  const url = `${JUPITER_PRICE_URL}?ids=${mints.join(',')}`
  const body = await fetchJson<Record<string, JupiterEntry>>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
  assertShape(body && typeof body === 'object' && !Array.isArray(body), 'not an object of prices', JUPITER_PRICE_URL)
  return body
}

type CorporateActions = {
  nodes?: {
    caType?: unknown;
    status?: unknown;
    effectiveTimeUtc?: unknown;
    affectedTokens?: { xstockSymbol?: unknown; effectiveTimeUtc?: unknown }[];
  }[];
}

/** True when a split of this token is announced within 2 days, or without a date. */
export function hasSplitAround(body: CorporateActions, symbol: string, now = Date.now()): boolean {
  assertShape(Array.isArray(body?.nodes), 'corporate actions: nodes')
  return body.nodes.some(action => {
    if (!SPLIT_TYPES.includes(action.caType as string) || action.status === 'Cancelled') return false
    const token = action.affectedTokens?.find(t => t.xstockSymbol === symbol)
    const effectiveAt = Date.parse(String(token?.effectiveTimeUtc ?? action.effectiveTimeUtc))
    return Number.isNaN(effectiveAt) || Math.abs(effectiveAt - now) <= SPLIT_WINDOW_MS
  })
}

/**
 * The issuer's indicative USD price per share. null: it has none, or a split is too close. Throws when a read fails.
 * `splitSymbol`: the token the issuer's corporate actions name, when it isn't the priced one.
 */
export async function fetchIssuerPrice(symbol: string, splitSymbol = symbol): Promise<number | null> {
  const api = mallowConfig.stockIssuers.xstocks.apiUrl
  const encoded = encodeURIComponent(symbol)
  const signal = AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS)
  const [actions, data] = await Promise.all([
    fetchJson<CorporateActions>(
      `${api}/corporate-actions/upcoming?symbol=${encodeURIComponent(splitSymbol)}&pageSize=100&sortBy=createdTimeUtc&sortOrder=desc`,
      { signal }),
    fetchJson<{ quote?: unknown }>(`${api}/assets/${encoded}/price-data`, { signal }),
  ])
  assertShape(data && (data.quote === null || typeof data.quote === 'number'), `${symbol}: price-data quote`)
  return !hasSplitAround(actions, splitSymbol) && isPrice(data.quote) ? data.quote : null
}

export const DEFILLAMA_COINS_URL = 'https://coins.llama.fi'
export const DEXSCREENER_TOKENS_URL = 'https://api.dexscreener.com/tokens/v1'
/** Tokens per DefiLlama call (a URL of about 5,000 characters) and per DexScreener call. */
const DEFILLAMA_BATCH = 100
const DEXSCREENER_BATCH = 30
/** DefiLlama's own measure of how sure it is of a price. */
const MIN_CONFIDENCE = 0.8
const MAX_DEFILLAMA_AGE_MS = 24 * 3_600_000
/** The chains' names at both sources. */
const PRICE_CHAINS: Record<number, string> = { [base.id]: 'base' }

/** A percent change as a fraction. Exactly 0 is a closed market, not a price that held: no change (ADR 0019). */
function fraction(percent: unknown): number | null {
  return typeof percent === 'number' && Number.isFinite(percent) && percent > -100 && percent !== 0 ? percent / 100 : null
}

export type DefiLlamaEntry = { price?: unknown; decimals?: unknown; confidence?: unknown; timestamp?: unknown /* s */ }

/** DefiLlama's price of one token, or null when it has none we can use. */
export function defiLlamaPrice(entry: DefiLlamaEntry | undefined, decimals: number, now = Date.now()): number | null {
  if (!entry || !isPrice(entry.price) || entry.decimals !== decimals) return null
  if (typeof entry.confidence !== 'number' || !(entry.confidence >= MIN_CONFIDENCE)) return null
  if (typeof entry.timestamp !== 'number' || !(now - entry.timestamp * 1000 < MAX_DEFILLAMA_AGE_MS)) return null
  return entry.price
}

export type DexScreenerPair = {
  baseToken?: { address?: unknown };
  priceUsd?: unknown;
  priceChange?: { h24?: unknown }; // percent
  liquidity?: { usd?: unknown };
}

/** The price of the deepest pool where this token is the base one, with at least $1,000 of liquidity, or null. */
export function dexScreenerPrice(pairs: DexScreenerPair[], address: string): StockPrice | null {
  let deepest: { liquidity: number; price: number; change: unknown } | undefined
  for (const { baseToken, priceUsd, priceChange, liquidity } of pairs) {
    if (typeof baseToken?.address !== 'string' || baseToken.address.toLowerCase() !== address.toLowerCase()) continue
    const price = Number(priceUsd)
    const usd = liquidity?.usd
    if (!isPrice(price) || typeof usd !== 'number' || !(usd >= MIN_LIQUIDITY_USD)) continue
    if (!deepest || usd > deepest.liquidity) deepest = { liquidity: usd, price, change: priceChange?.h24 }
  }
  return deepest ? { price: deepest.price, priceSource: 'dexscreener', change24h: fraction(deepest.change) } : null
}

/** `ids`: `<chain>:<address>`, at most DEFILLAMA_BATCH. The answer's keys are lowercased. */
async function fetchDefiLlama<T>(path: 'prices/current' | 'percentage', ids: string[], query = ''): Promise<Map<string, T>> {
  const url = `${DEFILLAMA_COINS_URL}/${path}/${ids.join(',')}${query}`
  const body = await fetchJson<{ coins?: Record<string, T> }>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
  assertShape(body?.coins && typeof body.coins === 'object', 'coins', `${DEFILLAMA_COINS_URL}/${path}`)
  return new Map(Object.entries(body.coins).map(([id, value]) => [id.toLowerCase(), value]))
}

export const fetchDefiLlamaPrices = (ids: string[]) => fetchDefiLlama<DefiLlamaEntry>('prices/current', ids)
/** 24h changes, in percent. */
export const fetchDefiLlamaChanges = (ids: string[]) => fetchDefiLlama<unknown>('percentage', ids, '?period=24h')

/** At most DEXSCREENER_BATCH tokens of one chain. */
export async function fetchDexScreenerPairs(chain: string, addresses: string[]): Promise<DexScreenerPair[]> {
  const url = `${DEXSCREENER_TOKENS_URL}/${chain}/${addresses.join(',')}`
  const body = await fetchJson<DexScreenerPair[]>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
  assertShape(Array.isArray(body), 'not a list of pairs', DEXSCREENER_TOKENS_URL)
  return body
}

type Token = { address: SolanaAddress; symbol: string }

/** `failed`: there is no price because a read failed. */
type CachedPrice = { price: StockPrice; failed: boolean }

const cache = new LRUCache<string, CachedPrice>({
  max: STOCK_PRICE_CACHE_MAX_ENTRIES,
  ttl: STOCK_PRICE_CACHE_TTL_MS,
  ttlResolution: 0, // and no allowStale: an old price is never served instead of a failed call
})

/** For tests. */
export function clearStockPriceCache() {
  cache.clear()
}

/** The cached prices of these tokens, the ones still to read, and where to keep them. */
function priceBatch<A extends string, T extends { address: A }>(tokens: T[], keyOf: (token: T) => string, force: boolean) {
  const prices = new Map<A, StockPrice>()
  const failed = new Set<A>()
  const keep = (address: A, entry: CachedPrice) => {
    prices.set(address, entry.price)
    if (entry.failed) failed.add(address)
  }
  const missing = tokens.filter(token => {
    const cached = force ? undefined : cache.get(keyOf(token))
    if (cached) keep(token.address, cached)
    return !cached
  })
  // After a failed call the result is only kept for a short time, to try again soon.
  const store = (token: T, price: StockPrice, readFailed: boolean) => {
    const entry = { price, failed: readFailed && price.price === null }
    cache.set(keyOf(token), entry, { ttl: readFailed ? SHORT_CACHE_TTL_MS : STOCK_PRICE_CACHE_TTL_MS })
    keep(token.address, entry)
  }
  return { prices, failed, missing, store }
}

/** That Jupiter has no price for an xStock read only for its change. Not its price: the issuer wasn't asked. */
const noChangeKey = (token: Token) => `no-change:${token.address}`

/**
 * mint → USD price **per share** of xStocks. Never throws: a token without a price has `price: null`, and is in `failed`
 * when that is because a read failed. `force` refetches.
 * `changeOnly`: xStocks wanted only for their 24h change (ADR 0025). They are read in the same Jupiter calls, without
 * the issuer's quote: one Jupiter can't price has no entry.
 */
export async function getStockPrices(
  tokens: Token[],
  { force = false, changeOnly = [] }: { force?: boolean; changeOnly?: Token[] } = {}
) {
  const asked = new Set(tokens.map(token => token.address))
  const extra = new Map(changeOnly.filter(token => !asked.has(token.address)).map(token => [token.address, token]))
  const { prices, failed, missing, store } =
    priceBatch<SolanaAddress, Token>([...tokens, ...extra.values()], token => `solana:${token.address}`, force)
  const unread = missing.filter(token => asked.has(token.address) || force || !cache.has(noChangeKey(token)))

  const fallbacks: { token: Token; jupiterFailed: boolean }[] = []
  for (let i = 0; i < unread.length; i += JUPITER_BATCH) {
    const batch = unread.slice(i, i + JUPITER_BATCH)
    let answer: Record<string, JupiterEntry> = {}
    let jupiterFailed = false
    try {
      answer = await fetchJupiterPrices(batch.map(t => t.address))
    } catch (error) {
      jupiterFailed = true
      console.error('stock prices: Jupiter failed:', (error as Error).message.slice(0, 80))
    }
    for (const token of batch) {
      const price = jupiterPrice(answer[token.address])
      if (price) store(token, price, false)
      else if (asked.has(token.address)) fallbacks.push({ token, jupiterFailed })
      else {
        cache.set(noChangeKey(token), { price: NO_PRICE, failed: false },
          { ttl: jupiterFailed ? SHORT_CACHE_TTL_MS : STOCK_PRICE_CACHE_TTL_MS })
      }
    }
  }

  for (let i = 0; i < fallbacks.length; i += ISSUER_CONCURRENCY) {
    await Promise.all(fallbacks.slice(i, i + ISSUER_CONCURRENCY).map(async ({ token, jupiterFailed }) => {
      try {
        const quote = await fetchIssuerPrice(token.symbol)
        store(token, quote === null ? NO_PRICE : { price: quote, priceSource: 'issuer', change24h: null }, jupiterFailed)
      } catch (error) {
        console.error(`stock prices: issuer failed for ${token.symbol}:`, (error as Error).message.slice(0, 200))
        store(token, NO_PRICE, true)
      }
    }))
  }
  return { prices, failed }
}

type EvmToken = { chainId: number; address: EvmAddressInternal; decimals: number }

/**
 * address → USD price **per token** of Coinbase stocks (ADR 0019). Never throws: a token without a price has
 * `price: null`, and is in `failed` when that is because a read failed. `force` refetches.
 */
export async function getCoinbaseStockPrices(tokens: EvmToken[], { force = false }: { force?: boolean } = {}) {
  const idOf = ({ chainId, address }: EvmToken) => `${PRICE_CHAINS[chainId]}:${address}`
  const { prices, failed, missing, store } = priceBatch<EvmAddressInternal, EvmToken>(
    tokens, token => `${token.chainId}:${token.address.toLowerCase()}`, force)

  const fallbacks: { token: EvmToken; llamaFailed: boolean }[] = []
  for (let i = 0; i < missing.length; i += DEFILLAMA_BATCH) {
    const batch = missing.slice(i, i + DEFILLAMA_BATCH)
    let answer = new Map<string, DefiLlamaEntry>()
    let llamaFailed = false
    try {
      answer = await fetchDefiLlamaPrices(batch.map(idOf))
    } catch (error) {
      llamaFailed = true
      console.error('stock prices: DefiLlama failed:', (error as Error).message.slice(0, 80))
    }
    const priced: { token: EvmToken; price: number }[] = []
    for (const token of batch) {
      const price = defiLlamaPrice(answer.get(idOf(token).toLowerCase()), token.decimals)
      if (price === null) fallbacks.push({ token, llamaFailed })
      else priced.push({ token, price })
    }
    if (!priced.length) continue
    // When the change can't be read, the price stays without it.
    let changes = new Map<string, unknown>()
    let changesFailed = false
    try {
      changes = await fetchDefiLlamaChanges(priced.map(({ token }) => idOf(token)))
    } catch (error) {
      changesFailed = true
      console.error('stock prices: DefiLlama 24h change failed:', (error as Error).message.slice(0, 80))
    }
    for (const { token, price } of priced) {
      const change24h = fraction(changes.get(idOf(token).toLowerCase()))
      store(token, { price, priceSource: 'defillama', change24h }, changesFailed)
    }
  }

  for (let i = 0; i < fallbacks.length; i += DEXSCREENER_BATCH) {
    const batch = fallbacks.slice(i, i + DEXSCREENER_BATCH)
    let pairs: DexScreenerPair[] | null = null
    try {
      // One chain per call: every Coinbase stock is on the same one.
      pairs = await fetchDexScreenerPairs(PRICE_CHAINS[batch[0].token.chainId], batch.map(({ token }) => token.address))
    } catch (error) {
      console.error('stock prices: DexScreener failed:', (error as Error).message.slice(0, 80))
    }
    for (const { token, llamaFailed } of batch) {
      const price = pairs && dexScreenerPrice(pairs, token.address)
      store(token, price ?? NO_PRICE, llamaFailed || !pairs)
    }
  }

  const quotes = new Map([...prices].map(([address, price]): [EvmAddressInternal, Quote] => [address, { ...price, per: 'token' }]))
  return { prices: quotes, failed }
}

/**
 * bToken symbol → USD price **per share** (issue #116): the issuer's indicative quote, with no 24h change. Never throws:
 * a token without a price has `price: null`. `force` refetches.
 */
export async function getBackedStockPrices(
  tokens: Pick<BackedStockVersion, 'quoteSymbol' | 'replacedBy'>[],
  { force = false }: { force?: boolean } = {}
) {
  // One price per product, whatever the chain, wrapped or not: here its symbol stands for an address.
  const products = [...new Map(tokens.map(({ quoteSymbol, replacedBy }) =>
    [quoteSymbol, { address: quoteSymbol, splitSymbol: replacedBy ?? quoteSymbol }])).values()]
  const { prices, missing, store } =
    priceBatch<string, typeof products[number]>(products, token => `backed:${token.address}`, force)

  await Promise.all(missing.map(async token => {
    try {
      const quote = await fetchIssuerPrice(token.address, token.splitSymbol)
      store(token, quote === null ? NO_PRICE : { price: quote, priceSource: 'issuer', change24h: null }, false)
    } catch (error) {
      console.error(`stock prices: issuer failed for ${token.address}:`, (error as Error).message.slice(0, 200))
      store(token, NO_PRICE, true)
    }
  }))

  return new Map([...prices].map(([symbol, price]): [string, Quote] => [symbol, { ...price, per: 'share' }]))
}
