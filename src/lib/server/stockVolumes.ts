/**
 * USD traded on chain in the last 24 hours, for Explore's Volume column (issue #173). Server only, read-only, no source
 * here needs a key. It is the token's own on its chain: never the share's, nor its issuers' together.
 *
 * xStocks: Jupiter Tokens API v2 (https://developers.jup.ag/docs/api-reference/tokens/search),
 * `stats24h.buyVolume + sellVolume`. A swap is counted as a buy or as a sell, never as both.
 *
 * Coinbase: DexScreener (https://docs.dexscreener.com/api/reference), `volume.h24` added up over the token's pools. One
 * call per token: `/tokens/v1`, which takes 30 tokens at once, answers with a single pool for each.
 *
 * It must not hold back the price: a saved volume is served at once and read again behind the answer, and one never read
 * is waited for STOCK_VOLUME_WAIT_MS at most, and not at all while its source takes longer than that.
 */
import { LRUCache } from 'lru-cache'
import { base } from 'viem/chains'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import { stockKey, type StockToken } from '@/lib/stocks'
import {
  SHORT_CACHE_TTL_MS, STOCK_PRICE_CACHE_MAX_ENTRIES, STOCK_SOURCE_TIMEOUT_MS, STOCK_VOLUME_CACHE_TTL_MS,
  STOCK_VOLUME_MAX_AGE_MS, STOCK_VOLUME_WAIT_MS,
} from './limits'

export const JUPITER_TOKENS_URL = 'https://api.jup.ag/tokens/v2/search'
export const DEXSCREENER_POOLS_URL = 'https://api.dexscreener.com/token-pairs/v1'
/** The chains' names at DexScreener. */
const POOL_CHAINS: Record<number, string> = { [base.id]: 'base' }

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Their sum. null when nothing was traded or nothing is said: never a $0 that only means "not known". */
function sumOf(volumes: unknown[]): number | null {
  const sum = volumes.filter(isAmount).reduce((total, volume) => total + volume, 0)
  return sum > 0 ? sum : null
}

export type JupiterToken = { id?: unknown; stats24h?: { buyVolume?: unknown; sellVolume?: unknown } /* USD */ }

export const jupiterVolume = (token: JupiterToken | undefined) =>
  sumOf([token?.stats24h?.buyVolume, token?.stats24h?.sellVolume])

export type DexScreenerPool = {
  baseToken?: { address?: unknown };
  quoteToken?: { address?: unknown };
  volume?: { h24?: unknown }; // USD, absent without a trade
}

/** Over every pool of the token, whichever side it is on. */
export function dexScreenerVolume(pools: DexScreenerPool[], address: string): number | null {
  const isToken = (value: unknown) => typeof value === 'string' && value.toLowerCase() === address.toLowerCase()
  return sumOf(pools
    .filter(({ baseToken, quoteToken }) => isToken(baseToken?.address) || isToken(quoteToken?.address))
    .map(({ volume }) => volume?.h24))
}

/** Mints per Jupiter call. */
const JUPITER_BATCH = 100

/** At most JUPITER_BATCH mints. A mint Jupiter doesn't know is absent. */
export async function fetchJupiterTokens(mints: string[]): Promise<JupiterToken[]> {
  const url = `${JUPITER_TOKENS_URL}?query=${mints.join(',')}`
  const body = await fetchJson<JupiterToken[]>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
  assertShape(Array.isArray(body), 'not a list of tokens', JUPITER_TOKENS_URL)
  return body
}

export async function fetchDexScreenerPools(chain: string, address: string): Promise<DexScreenerPool[]> {
  const url = `${DEXSCREENER_POOLS_URL}/${chain}/${address}`
  const body = await fetchJson<DexScreenerPool[]>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
  assertShape(Array.isArray(body), 'not a list of pools', DEXSCREENER_POOLS_URL)
  return body
}

type SavedVolume = { volume: number | null; freshUntil: number }

const cache = new LRUCache<string, SavedVolume>({
  max: STOCK_PRICE_CACHE_MAX_ENTRIES, ttl: STOCK_VOLUME_MAX_AGE_MS, ttlResolution: 0,
})
/** The reads running now, by token. */
const reading = new Map<string, Promise<void>>()

type Source = 'Jupiter' | 'DexScreener'
const sourceOf = (token: StockToken): Source => token.chainId === 'solana' ? 'Jupiter' : 'DexScreener'
/** The sources with a call that took longer than the wait, until one of theirs is quick again. */
const slow = new Set<Source>()

/** Notes in `slow` how long the source takes, whether it answers or fails. */
async function timed<T>(source: Source, call: Promise<T>): Promise<T> {
  let late = false
  const timer = setTimeout(() => { late = true; slow.add(source) }, STOCK_VOLUME_WAIT_MS)
  try {
    return await call
  } finally {
    clearTimeout(timer)
    if (!late) slow.delete(source)
  }
}

/** For tests. */
export function clearStockVolumeCache() {
  cache.clear()
  reading.clear()
  slow.clear()
}

/** Resolves when the reads running now are done. For tests. */
export const stockVolumeReadsDone = () => Promise.all(reading.values())

/** `undefined`: the read failed. What was saved then stays until it is too old, and the source is soon asked again. */
function save(token: StockToken, volume: number | null | undefined) {
  const key = stockKey(token)
  const saved = cache.get(key)
  if (volume === undefined && saved) {
    saved.freshUntil = Date.now() + SHORT_CACHE_TTL_MS // changed in place: its age stays
    return
  }
  const freshFor = volume === undefined ? SHORT_CACHE_TTL_MS : STOCK_VOLUME_CACHE_TTL_MS
  cache.set(key, { volume: volume ?? null, freshUntil: Date.now() + freshFor })
}

function failed(source: string, tokens: StockToken[], error: unknown) {
  console.error(`stock volumes: ${source} failed:`, (error as Error).message.slice(0, 80))
  tokens.forEach(token => save(token, undefined))
}

export type SolanaToken = Extract<StockToken, { chainId: 'solana' }>
type EvmToken = Exclude<StockToken, SolanaToken>

/** `along`: read in the same call. A failure isn't saved for them, so their own request still waits for a read. */
async function readSolana(asked: SolanaToken[], along: SolanaToken[]) {
  const tokens = [...asked, ...along]
  try {
    const answer = await timed('Jupiter', fetchJupiterTokens(tokens.map(token => token.address)))
    const byMint = new Map(answer.map(entry => [entry.id, entry]))
    tokens.forEach(token => save(token, jupiterVolume(byMint.get(token.address))))
  } catch (error) {
    failed('Jupiter', asked, error)
  }
}

async function readEvm(token: EvmToken) {
  try {
    const pools = await timed('DexScreener', fetchDexScreenerPools(POOL_CHAINS[token.chainId], token.address))
    save(token, dexScreenerVolume(pools, token.address))
  } catch (error) {
    failed('DexScreener', [token], error)
  }
}

function track(tokens: StockToken[], read: Promise<void>) {
  const done = read.finally(() => tokens.forEach(token => reading.delete(stockKey(token))))
  tokens.forEach(token => reading.set(stockKey(token), done))
}

/** Resolves when `done` does, or after `ms`. */
async function atMost(ms: number, done: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([done, new Promise(resolve => { timer = setTimeout(resolve, ms) })])
  clearTimeout(timer)
}

/** Neither fresh nor being read. */
function isDue(token: StockToken): boolean {
  const saved = cache.get(stockKey(token))
  return (!saved || Date.now() >= saved.freshUntil) && !reading.has(stockKey(token))
}

/**
 * The 24h volume of these listed tokens, in their order. null: not known (none traded, none said, a failed read, or one
 * still running). Never throws. `next`: Solana tokens likely asked soon, read along when Jupiter is called anyway, so
 * that "Show more" takes nothing from the quota it shares with the prices.
 */
export async function getStockVolumes(tokens: StockToken[], next: SolanaToken[] = []): Promise<(number | null)[]> {
  const due = tokens.filter(isDue)
  const solana = due.filter((token): token is SolanaToken => token.chainId === 'solana')
  if (solana.length) {
    const asked = new Set(tokens.map(stockKey))
    const along = next.filter(token => !asked.has(stockKey(token)) && isDue(token)).slice(0, JUPITER_BATCH - solana.length)
    track([...solana, ...along], readSolana(solana, along))
  }
  for (const token of due) if (token.chainId !== 'solana') track([token], readEvm(token as EvmToken))

  // Only a token with nothing saved is waited for, and not from a source that is slow now.
  const unread = tokens.filter(token => !cache.has(stockKey(token)) && !slow.has(sourceOf(token)))
    .map(token => reading.get(stockKey(token)))
  if (unread.length) await atMost(STOCK_VOLUME_WAIT_MS, Promise.all(unread))
  return tokens.map(token => cache.get(stockKey(token))?.volume ?? null)
}
