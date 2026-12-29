/**
 * The stocks mallow knows, from the issuer's own public list (ADR 0017): a token is a stock only if its address is in
 * it. https://docs.xstocks.fi/apis/openapi (public, no key). Server only, read-only.
 */
import { LRUCache } from 'lru-cache'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import { isSolanaAddress } from '@/lib/solana'
import type { Stock } from '@/lib/stocks'
import { STOCK_LIST_CACHE_TTL_MS, STOCK_SOURCE_TIMEOUT_MS } from './limits'

export const STOCK_LIST_URL = `${mallowConfig.stockIssuers.xstocks.apiUrl}/assets`

/** A safety bound (16 pages on 2026-12-29). */
const MAX_PAGES = 100

type Asset = {
  name?: unknown;
  symbol?: unknown;
  isin?: unknown;
  underlying?: { symbol?: unknown; isin?: unknown } | null;
  underlyingSymbol?: unknown; // deprecated by `underlying`
  underlyingIsin?: unknown; // deprecated by `underlying`
  deployments?: { network?: unknown; address?: unknown }[];
  logo?: unknown;
}
type AssetPage = { nodes?: Asset[]; page?: { hasNextPage?: unknown } }

const text = (...values: unknown[]) => values.find((v): v is string => typeof v === 'string' && v !== '')

/** The issuer's logo, only as https on its own host. Never a reason to fail the list. */
function issuerLogo(value: unknown): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const { protocol, host, href } = new URL(value)
  return protocol === 'https:' && host === mallowConfig.stockIssuers.xstocks.logoHost ? href : null
}

/** Every page, or an error: a short list would hide stocks without saying so. Not cached. */
export async function fetchStockList(): Promise<Stock[]> {
  const stocks = new Map<string, Stock>()
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${STOCK_LIST_URL}?page=${page}`
    const body = await fetchJson<AssetPage>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
    assertShape(Array.isArray(body?.nodes) && typeof body.page?.hasNextPage === 'boolean', 'nodes / page.hasNextPage', url)
    for (const asset of body.nodes) {
      const symbol = text(asset.symbol)
      const name = text(asset.name)
      assertShape(symbol && name && Array.isArray(asset.deployments), 'asset symbol / name / deployments', url)
      for (const deployment of asset.deployments) {
        if (deployment.network !== 'Solana') continue
        const address = deployment.address
        assertShape(isSolanaAddress(address), `${symbol}: Solana address`, url)
        const isin = text(asset.underlying?.isin, asset.underlyingIsin, asset.isin)
        assertShape(isin, `${symbol}: ISIN`, url)
        const stock = stocks.get(isin) ?? {
          isin,
          ticker: text(asset.underlying?.symbol, asset.underlyingSymbol, symbol)!,
          name: name.replace(/ xStock$/, ''),
          versions: [],
        }
        stock.versions.push({ issuer: 'xstocks', chain: 'solana', address, symbol, logo: issuerLogo(asset.logo) })
        stocks.set(isin, stock)
      }
    }
    if (!body.page.hasNextPage) {
      assertShape(stocks.size > 0, 'no asset on Solana', url)
      return [...stocks.values()]
    }
  }
  assertShape(false, `more than ${MAX_PAGES} pages`, STOCK_LIST_URL)
}

const cache = new LRUCache<'xstocks', Stock[]>({
  max: 1,
  ttl: STOCK_LIST_CACHE_TTL_MS,
  ttlResolution: 0,
  // A failed refresh keeps and serves the last good list, and the next call tries again.
  allowStaleOnFetchRejection: true,
  noDeleteOnFetchRejection: true,
  fetchMethod: () => fetchStockList(),
})

/** For tests. */
export function clearStockListCache() {
  cache.clear()
}

/** The stock list, cached. Throws when it has never been read. */
export async function getStockList(): Promise<Stock[]> {
  const stocks = await cache.fetch('xstocks')
  if (!stocks) throw new Error('stock list: no result')
  return stocks
}
