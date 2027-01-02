/**
 * USD traded on chain in the last 24 hours, for Explore's Volume column (issue #173) and its order (ADR 0027). Server
 * only, read-only, no source here needs a key. It is the token's own on its chain: never the share's, nor its issuers'
 * together.
 *
 * xStocks: Jupiter Tokens API v2 (https://developers.jup.ag/docs/api-reference/tokens/search),
 * `stats24h.buyVolume + sellVolume`. Jupiter doesn't document whether a swap is in both: it is taken to be a buy or a
 * sell, never both (inferred from TSLAx on 2027-01-02: 18,614 buys against 21,209 sells, about $48 each on both sides).
 * If that is wrong, xStocks volumes are doubled.
 *
 * Coinbase: DexScreener (https://docs.dexscreener.com/api/reference), `volume.h24` added up over the token's pools. One
 * call per token: `/tokens/v1`, which takes 30 tokens at once, answers with a single pool for each.
 *
 * The order needs the volume of every listed token, so the app reads them all in the background (src/instrumentation.ts),
 * about hourly, and keeps them in memory. A request only takes what is there: none waits for a source.
 */
import { LRUCache } from 'lru-cache'
import { chunk } from 'lodash'
import { base } from 'viem/chains'
import { assertShape, type AdapterError } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import { exploreListing, STOCK_ISSUERS, stockKey, type StockToken } from '@/lib/stocks'
import { isFeatureOn } from './features'
import {
  STOCK_PRICE_CACHE_MAX_ENTRIES, STOCK_SOURCE_TIMEOUT_MS, STOCK_VOLUME_DEXSCREENER_INTERVAL_MS,
  STOCK_VOLUME_JUPITER_INTERVAL_MS, STOCK_VOLUME_MAX_AGE_MS, STOCK_VOLUME_MAX_FAILURES, STOCK_VOLUME_REFRESH_INTERVAL_MS,
  STOCK_VOLUME_RETRY_MS,
} from './limits'
import { processState } from './processState'
import { getStockLists } from './stockList'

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

// One per process: the background read and the API routes are separate bundles (processState).
const state = processState('stockVolumes', () => ({
  // Only known volumes. Each expires on its own when it can't be read again.
  volumes: new LRUCache<string, number>({
    max: STOCK_PRICE_CACHE_MAX_ENTRIES, ttl: STOCK_VOLUME_MAX_AGE_MS, ttlResolution: 0,
  }),
  /** Whether a pass has ended since the start. */
  passed: false,
  timer: undefined as ReturnType<typeof setTimeout> | undefined,
}))

/** The 24h volume of a listed token. null: not known (none traded, none said, or not read). */
export const stockVolume = (token: StockToken): number | null => state.volumes.get(stockKey(token)) ?? null

/** No pass has ended yet: the volumes are still to come. */
export const stockVolumesPending = () => !state.passed

type SolanaToken = Extract<StockToken, { chainId: 'solana' }>
type EvmToken = Exclude<StockToken, SolanaToken>
const isSolana = (token: StockToken): token is SolanaToken => token.chainId === 'solana'
const isEvm = (token: StockToken): token is EvmToken => !isSolana(token)

/** The volume of each of these tokens, in their order, in one call. */
async function readJupiter(tokens: SolanaToken[]): Promise<(number | null)[]> {
  const answer = await fetchJupiterTokens(tokens.map(token => token.address))
  const byMint = new Map(answer.map(entry => [entry.id, entry]))
  return tokens.map(token => jupiterVolume(byMint.get(token.address)))
}

async function readDexScreener([token]: EvmToken[]): Promise<(number | null)[]> {
  const pools = await fetchDexScreenerPools(POOL_CHAINS[token.chainId], token.address)
  return [dexScreenerVolume(pools, token.address)]
}

const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })

/**
 * The calls of one source, one at a time and at least `intervalMs` apart, into `found`. A failed one is made once more
 * after the others. Returns false when STOCK_VOLUME_MAX_FAILURES failed in a row and the source was left there.
 */
async function readSource<T extends StockToken>(
  source: string, calls: T[][], intervalMs: number, read: (tokens: T[]) => Promise<(number | null)[]>,
  found: Map<string, number | null>,
): Promise<boolean> {
  const queue = calls.map(tokens => ({ tokens, again: true }))
  let failures = 0
  for (let i = 0; i < queue.length; i++) { // the queue grows
    const { tokens, again } = queue[i]
    const spacing = pause(intervalMs)
    try {
      const volumes = await read(tokens)
      tokens.forEach((token, j) => found.set(stockKey(token), volumes[j]))
      failures = 0
    } catch (error) {
      const { message, source: url } = error as AdapterError
      // Without the URL: it would push the HTTP status out of the line.
      console.error(`stock volumes: ${source} failed:`, (url ? message.replace(` ${url}`, '') : message).slice(0, 80))
      if (++failures >= STOCK_VOLUME_MAX_FAILURES) return false
      if (again) queue.push({ tokens, again: false })
    }
    if (i < queue.length - 1) await spacing
  }
  return true
}

/**
 * One pass: reads the volume of every token Explore lists, and saves them all at once at the end, so the order doesn't
 * move while it runs. A token whose read failed keeps its last volume. Returns false when a list or a source was left
 * out.
 */
export async function refreshStockVolumes(): Promise<boolean> {
  const { stocks, failed } = await getStockLists(STOCK_ISSUERS)
  const tokens: StockToken[] = exploreListing(stocks)
  const found = new Map<string, number | null>()
  const complete = await Promise.all([
    readSource('Jupiter', chunk(tokens.filter(isSolana), JUPITER_BATCH), STOCK_VOLUME_JUPITER_INTERVAL_MS,
      readJupiter, found),
    readSource('DexScreener', chunk(tokens.filter(isEvm), 1), STOCK_VOLUME_DEXSCREENER_INTERVAL_MS,
      readDexScreener, found),
  ])
  for (const [key, volume] of found) {
    if (volume === null) state.volumes.delete(key)
    else state.volumes.set(key, volume)
  }
  state.passed = true
  return !failed.length && complete.every(Boolean)
}

/** Started by src/instrumentation.ts. Returns false when nothing was: stocks off, or already running. */
export function startStockVolumeRefresh(): boolean {
  if (!isFeatureOn('stocks') || state.timer) return false
  const schedule = (delay: number) => {
    const timer = setTimeout(async () => {
      const complete = await refreshStockVolumes().catch(error => {
        console.error('stock volumes: the read failed:', (error as Error).message.slice(0, 80))
        return false
      })
      if (state.timer === timer) schedule(complete ? STOCK_VOLUME_REFRESH_INTERVAL_MS : STOCK_VOLUME_RETRY_MS)
    }, delay)
    timer.unref?.() // never keeps the process alive
    state.timer = timer
  }
  console.info(`Stocks: 24h volumes, read about every ${Math.round(STOCK_VOLUME_REFRESH_INTERVAL_MS / 60_000)} min`)
  schedule(0)
  return true
}

/** For tests. */
export function resetStockVolumes() {
  clearTimeout(state.timer)
  state.timer = undefined
  state.volumes.clear()
  state.passed = false
}
