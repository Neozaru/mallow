/**
 * USD price of a tokenized stock and its 24h change. Server only, read-only, no source here needs a key.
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
 * These are a token's own price. The backup for a token without one, or without a 24h change, is in `./stockBackup`
 * (ADR 0026): a saved price stays its source's own. A saved price is served at once and read again behind the answer:
 * only a token never priced, or not for long, waits for its source.
 */
import { LRUCache } from 'lru-cache'
import { base } from 'viem/chains'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import type { BackedStockVersion, Quote, StockPrice } from '@/lib/stocks'
import {
  SHORT_CACHE_TTL_MS, SPLIT_CHECK_MAX_AGE_MS, SPLIT_CHECK_TTL_MS, STOCK_PRICE_CACHE_MAX_ENTRIES, STOCK_PRICE_CACHE_TTL_MS,
  STOCK_PRICE_KEEP_MS, STOCK_PRICE_MAX_AGE_MS, STOCK_SOURCE_TIMEOUT_MS,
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

/** When the token's multiplier changes, as Jupiter says. NaN without a date. */
const multiplierAt = (entry: JupiterEntry | undefined) => Date.parse(String(entry?.scaledUiConfig?.newMultiplierEffectiveAt))

/** Jupiter's answer for one mint, or null when it has no price we can use. */
export function jupiterPrice(entry: JupiterEntry | undefined, now = Date.now()): StockPrice | null {
  if (!entry || !isPrice(entry.usdPrice)) return null
  if (typeof entry.liquidity !== 'number' || !(entry.liquidity >= MIN_LIQUIDITY_USD)) return null
  const sinceMultiplier = now - multiplierAt(entry)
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

/** Whether a split is close, by the symbol the corporate actions name. `split` undefined: the read failed. */
const splits = new LRUCache<string, { split?: boolean; at: number }>({
  max: STOCK_PRICE_CACHE_MAX_ENTRIES, ttl: SPLIT_CHECK_MAX_AGE_MS, ttlResolution: 0,
})

async function readSplit(symbol: string, signal = AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS)): Promise<boolean> {
  const url = `${mallowConfig.stockIssuers.xstocks.apiUrl}/corporate-actions/upcoming?symbol=${encodeURIComponent(symbol)}`
    + '&pageSize=100&sortBy=createdTimeUtc&sortOrder=desc'
  const split = hasSplitAround(await fetchJson<CorporateActions>(url, { signal }), symbol)
  splits.set(symbol, { split, at: Date.now() })
  return split
}

/**
 * Whether a split of this token is close, for a backup price (ADR 0026). undefined: it couldn't be checked. An answer
 * already read is given at once, and read again behind it after an hour.
 */
export async function splitNear(symbol: string): Promise<boolean | undefined> {
  const known = splits.get(symbol)
  const failed = (error: unknown) => {
    console.error(`stock prices: split check failed for ${symbol}:`, (error as Error).message.slice(0, 200))
    return undefined
  }
  if (!known) {
    return readSplit(symbol).catch(error => {
      splits.set(symbol, { at: Date.now() }, { ttl: SHORT_CACHE_TTL_MS })
      return failed(error)
    })
  }
  if (known.split !== undefined && Date.now() - known.at >= SPLIT_CHECK_TTL_MS) void readSplit(symbol).catch(failed)
  return known.split
}

/**
 * The issuer's indicative USD price per share. null: it has none, or a split is too close. Throws when a read fails.
 * `splitSymbol`: the token the issuer's corporate actions name, when it isn't the priced one.
 */
export async function fetchIssuerPrice(symbol: string, splitSymbol = symbol): Promise<number | null> {
  const api = mallowConfig.stockIssuers.xstocks.apiUrl
  const signal = AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS)
  const [split, data] = await Promise.all([
    readSplit(splitSymbol, signal),
    fetchJson<{ quote?: unknown }>(`${api}/assets/${encodeURIComponent(symbol)}/price-data`, { signal }),
  ])
  assertShape(data && (data.quote === null || typeof data.quote === 'number'), `${symbol}: price-data quote`)
  return !split && isPrice(data.quote) ? data.quote : null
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

/**
 * `failed`: there is no price because a read failed. `at`: when the price was read. `splitsAt`: when the token's
 * multiplier changes, if known.
 */
type SavedPrice = { price: StockPrice; failed: boolean; at: number; freshUntil: number; splitsAt?: number }

const cache = new LRUCache<string, SavedPrice>({
  max: STOCK_PRICE_CACHE_MAX_ENTRIES, ttl: STOCK_PRICE_KEEP_MS, ttlResolution: 0,
})
/** The reads running behind an answer, by token. */
const behind = new Map<string, Promise<void>>()

/** For tests. */
export function clearStockPriceCache() {
  cache.clear()
  splits.clear()
  behind.clear()
}

/** Resolves when the reads running behind answers are done. For tests. */
export const stockPriceReadsDone = () => Promise.all(behind.values())

/** Young enough, and no multiplier change since it was read: a saved price is never carried across a split. */
const isUsable = ({ at, splitsAt = NaN }: SavedPrice, now: number) =>
  now - at < STOCK_PRICE_MAX_AGE_MS && !(splitsAt > at && splitsAt <= now)

/** `force`: read every source now. `hasBackup`: a token whose price has expired needn't wait when it has one. */
type Options<T> = { force?: boolean; hasBackup?: (token: T) => Promise<boolean> }
/** `split`: one is close, so no saved price stands in. */
type Save<T> = (token: T, price: StockPrice, readFailed: boolean, more?: { splitsAt?: number; split?: boolean }) => SavedPrice

/**
 * The prices of these tokens: saved ones at once, read again behind the answer when old; the others read now, by
 * `read`. A failing source leaves the saved price in place.
 */
async function fromSaved<A extends string, T extends { address: A }>(
  tokens: T[], keyOf: (token: T) => string, { force = false, hasBackup }: Options<T>,
  read: (tokens: T[], save: Save<T>) => Promise<void>,
) {
  const prices = new Map<A, StockPrice>()
  const failed = new Set<A>()
  const keep = (address: A, entry: Pick<SavedPrice, 'price' | 'failed'>) => {
    prices.set(address, entry.price)
    if (entry.failed) failed.add(address)
  }
  const save: Save<T> = (token, price, readFailed, { splitsAt, split } = {}) => {
    const key = keyOf(token)
    const now = Date.now()
    const saved = cache.get(key)
    // After a failed call the result is only fresh for a short time, to try again soon.
    const freshUntil = now + (readFailed ? SHORT_CACHE_TTL_MS : STOCK_PRICE_CACHE_TTL_MS)
    const noPrice = price.price === null
    const entry: SavedPrice = readFailed && noPrice && !split && saved && saved.price.price !== null && isUsable(saved, now)
      ? { ...saved, freshUntil }
      : { price, failed: readFailed && noPrice, at: now, freshUntil, splitsAt }
    cache.set(key, entry)
    return entry
  }

  const now = Date.now()
  const unread: T[] = []
  const old: T[] = []
  // Asked together: a split may have to be read.
  const looked = await Promise.all(tokens.map(async token => {
    const saved = force ? undefined : cache.get(keyOf(token))
    // A failed read without a price is tried again: that token was never priced.
    const usable = saved && isUsable(saved, now) && !(saved.failed && now >= saved.freshUntil) ? saved : undefined
    return { token, usable, backedUp: !usable && !!saved && !!await hasBackup?.(token) }
  }))
  for (const { token, usable, backedUp } of looked) {
    if (usable) {
      keep(token.address, usable)
      if (now >= usable.freshUntil) old.push(token)
    } else if (backedUp) {
      keep(token.address, { price: NO_PRICE, failed: false })
      old.push(token)
    } else unread.push(token)
  }

  const again = old.filter(token => !behind.has(keyOf(token)))
  if (again.length) {
    const reading = read(again, save)
      .catch(error => console.error('stock prices: refresh failed:', (error as Error).message.slice(0, 200)))
      .finally(() => again.forEach(token => behind.delete(keyOf(token))))
    again.forEach(token => behind.set(keyOf(token), reading))
  }
  await read(unread, (token, ...args) => {
    const entry = save(token, ...args)
    keep(token.address, entry)
    return entry
  })
  return { prices, failed }
}

type Token = { address: SolanaAddress; symbol: string }

/** Jupiter for these xStocks, then the issuer for the ones it can't price. */
async function readXStockPrices<T extends Token>(tokens: T[], save: Save<T>) {
  const fallbacks: { token: T; jupiterFailed: boolean; splitsAt: number }[] = []
  for (let i = 0; i < tokens.length; i += JUPITER_BATCH) {
    const batch = tokens.slice(i, i + JUPITER_BATCH)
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
      const splitsAt = multiplierAt(answer[token.address])
      if (price) save(token, price, false, { splitsAt })
      else fallbacks.push({ token, jupiterFailed, splitsAt })
    }
  }

  for (let i = 0; i < fallbacks.length; i += ISSUER_CONCURRENCY) {
    await Promise.all(fallbacks.slice(i, i + ISSUER_CONCURRENCY).map(async ({ token, jupiterFailed, splitsAt }) => {
      try {
        const quote = await fetchIssuerPrice(token.symbol)
        save(token, quote === null ? NO_PRICE : { price: quote, priceSource: 'issuer', change24h: null }, jupiterFailed,
          { splitsAt, split: splits.get(token.symbol)?.split })
      } catch (error) {
        console.error(`stock prices: issuer failed for ${token.symbol}:`, (error as Error).message.slice(0, 200))
        save(token, NO_PRICE, true, { split: splits.get(token.symbol)?.split })
      }
    }))
  }
}

/**
 * mint → USD price **per share** of xStocks. Never throws: a token without a price has `price: null`, and is in `failed`
 * when that is because a read failed.
 */
export function getStockPrices<T extends Token>(tokens: T[], options: Options<T> = {}) {
  return fromSaved<SolanaAddress, T>(tokens, token => `solana:${token.address}`, options, readXStockPrices)
}

type EvmToken = { chainId: number; address: EvmAddressInternal; decimals: number }

const idOf = ({ chainId, address }: EvmToken) => `${PRICE_CHAINS[chainId]}:${address}`

/** DefiLlama for these Coinbase tokens, then DexScreener for the ones it can't price. */
async function readCoinbasePrices<T extends EvmToken>(tokens: T[], save: Save<T>) {
  const fallbacks: { token: T; llamaFailed: boolean }[] = []
  for (let i = 0; i < tokens.length; i += DEFILLAMA_BATCH) {
    const batch = tokens.slice(i, i + DEFILLAMA_BATCH)
    let answer = new Map<string, DefiLlamaEntry>()
    let llamaFailed = false
    try {
      answer = await fetchDefiLlamaPrices(batch.map(idOf))
    } catch (error) {
      llamaFailed = true
      console.error('stock prices: DefiLlama failed:', (error as Error).message.slice(0, 80))
    }
    const priced: { token: T; price: number }[] = []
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
      save(token, { price, priceSource: 'defillama', change24h }, changesFailed)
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
      save(token, price ?? NO_PRICE, llamaFailed || !pairs)
    }
  }
}

/**
 * address → USD price **per token** of Coinbase stocks (ADR 0019). Never throws: a token without a price has
 * `price: null`, and is in `failed` when that is because a read failed.
 */
export async function getCoinbaseStockPrices<T extends EvmToken>(tokens: T[], options: Options<T> = {}) {
  const { prices, failed } = await fromSaved<EvmAddressInternal, T>(
    tokens, token => `${token.chainId}:${token.address.toLowerCase()}`, options, readCoinbasePrices)
  const quotes = new Map([...prices].map(([address, price]): [EvmAddressInternal, Quote] => [address, { ...price, per: 'token' }]))
  return { prices: quotes, failed }
}

type Product<T> = { address: string; splitSymbol: string; token: T }

async function readBackedPrices<T>(products: Product<T>[], save: Save<Product<T>>) {
  await Promise.all(products.map(async product => {
    const { address: symbol, splitSymbol } = product
    try {
      const quote = await fetchIssuerPrice(symbol, splitSymbol)
      save(product, quote === null ? NO_PRICE : { price: quote, priceSource: 'issuer', change24h: null }, false)
    } catch (error) {
      console.error(`stock prices: issuer failed for ${symbol}:`, (error as Error).message.slice(0, 200))
      save(product, NO_PRICE, true, { split: splits.get(splitSymbol)?.split })
    }
  }))
}

/**
 * bToken symbol → USD price **per share** (issue #116): the issuer's indicative quote, with no 24h change. Never throws:
 * a token without a price has `price: null`.
 */
export async function getBackedStockPrices<T extends Pick<BackedStockVersion, 'quoteSymbol' | 'replacedBy'>>(
  tokens: T[], { force, hasBackup }: Options<T> = {}
) {
  // One price per product, whatever the chain, wrapped or not: here its symbol stands for an address.
  const products = [...new Map(tokens.map(token =>
    [token.quoteSymbol, { address: token.quoteSymbol, splitSymbol: token.replacedBy ?? token.quoteSymbol, token }])).values()]
  const { prices, failed } = await fromSaved<string, Product<T>>(products, product => `backed:${product.address}`,
    { force, hasBackup: hasBackup && (product => hasBackup(product.token)) }, readBackedPrices)

  const quotes = new Map([...prices].map(([symbol, price]): [string, Quote] => [symbol, { ...price, per: 'share' }]))
  return { prices: quotes, failed }
}
