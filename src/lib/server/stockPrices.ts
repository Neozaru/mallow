/**
 * USD price **per share** of a tokenized stock and its 24h change (ADR 0017). Server only, read-only.
 * Jupiter Price v3 (https://developers.jup.ag/docs/price), else the issuer's quote
 * (https://docs.xstocks.fi/apis/openapi). Both need no key. A DEX pool price is per raw token: never use one here,
 * the amount (`uiAmount`) already includes the multiplier.
 */
import { LRUCache } from 'lru-cache'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import type { StockPrice } from '@/lib/stocks'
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

const NO_PRICE: StockPrice = { price: null, priceSource: null, change24h: null }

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

/** The issuer's indicative USD price per share. null: it has none, or a split is too close. Throws when a read fails. */
export async function fetchIssuerPrice(symbol: string): Promise<number | null> {
  const api = mallowConfig.stockIssuers.xstocks.apiUrl
  const encoded = encodeURIComponent(symbol)
  const signal = AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS)
  const [actions, data] = await Promise.all([
    fetchJson<CorporateActions>(
      `${api}/corporate-actions/upcoming?symbol=${encoded}&pageSize=100&sortBy=createdTimeUtc&sortOrder=desc`, { signal }),
    fetchJson<{ quote?: unknown }>(`${api}/assets/${encoded}/price-data`, { signal }),
  ])
  assertShape(data && (data.quote === null || typeof data.quote === 'number'), `${symbol}: price-data quote`)
  return !hasSplitAround(actions, symbol) && isPrice(data.quote) ? data.quote : null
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

/**
 * mint → price. Never throws: a token without a price has `price: null`, and is in `failed` when that is because a read
 * failed. `force` refetches.
 */
export async function getStockPrices(tokens: Token[], { force = false }: { force?: boolean } = {}) {
  const prices = new Map<string, StockPrice>()
  const failed = new Set<string>()
  const keep = (address: SolanaAddress, entry: CachedPrice) => {
    prices.set(address, entry.price)
    if (entry.failed) failed.add(address)
  }
  const missing = tokens.filter(token => {
    const cached = force ? undefined : cache.get(token.address)
    if (cached) keep(token.address, cached)
    return !cached
  })
  // After a failed call the result is only kept for a short time, to try again soon.
  const store = (token: Token, price: StockPrice, readFailed: boolean) => {
    const entry = { price, failed: readFailed && price.price === null }
    cache.set(token.address, entry, { ttl: readFailed ? SHORT_CACHE_TTL_MS : STOCK_PRICE_CACHE_TTL_MS })
    keep(token.address, entry)
  }

  const fallbacks: { token: Token; jupiterFailed: boolean }[] = []
  for (let i = 0; i < missing.length; i += JUPITER_BATCH) {
    const batch = missing.slice(i, i + JUPITER_BATCH)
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
      else fallbacks.push({ token, jupiterFailed })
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
