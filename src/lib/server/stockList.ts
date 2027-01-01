/**
 * The stocks mallow knows, from each issuer's own public list (ADR 0017, 0019): a token is a stock only if its address
 * is in it. https://docs.xstocks.fi/apis/openapi and https://docs.base.org/sdks/tokenized-stocks/overview (public, no
 * key). Server only, read-only. The lists are read and cached apart: one failing doesn't hide the other. Backed's
 * bTokens are a fixed list (`./backedStocks`).
 */
import { LRUCache } from 'lru-cache'
import { isAddress } from 'viem'
import { assertShape } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import { isSolanaAddress } from '@/lib/solana'
import { mergeStockLists, type Stock, type StockIssuer, type XStockVersion } from '@/lib/stocks'
import { BACKED_STOCKS } from './backedStocks'
import { STOCK_LIST_CACHE_TTL_MS, STOCK_SOURCE_TIMEOUT_MS } from './limits'

export const STOCK_LIST_URL = `${mallowConfig.stockIssuers.xstocks.apiUrl}/assets`
export const COINBASE_STOCK_LIST_URL = `${mallowConfig.stockIssuers.coinbase.apiUrl}/tokenized-stocks`

/** A safety bound (16 pages of xStocks and 6 of Coinbase on 2026-12-29). */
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
function issuerLogo(value: unknown, issuer: 'xstocks' | 'coinbase'): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const { protocol, host, href } = new URL(value)
  return protocol === 'https:' && host === mallowConfig.stockIssuers[issuer].logoHost ? href : null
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
        stock.versions.push({ issuer: 'xstocks', chainId: 'solana', address, symbol, logo: issuerLogo(asset.logo, 'xstocks') })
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

type CoinbaseToken = {
  contract_address?: unknown;
  symbol?: unknown;
  name?: unknown;
  decimals?: unknown;
  isin?: unknown;
  icon_url?: unknown;
  first_mint_date?: unknown;
}
type CoinbasePage = { tokens?: CoinbaseToken[]; next_page_token?: unknown }

/** Coinbase's stocks on Base (ADR 0019). Every page, or an error. Not cached. */
export async function fetchCoinbaseStockList(): Promise<Stock[]> {
  const { chainId } = mallowConfig.stockIssuers.coinbase
  const stocks = new Map<string, Stock>()
  let pageToken: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = pageToken ? `${COINBASE_STOCK_LIST_URL}?page_token=${encodeURIComponent(pageToken)}` : COINBASE_STOCK_LIST_URL
    const body = await fetchJson<CoinbasePage>(url, { signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS) })
    assertShape(Array.isArray(body?.tokens), 'tokens', url)
    for (const token of body.tokens) {
      const symbol = text(token.symbol)
      const name = text(token.name)
      const isin = text(token.isin)
      const { contract_address: address, decimals } = token
      assertShape(symbol && name && isin, 'token symbol / name / isin', url)
      assertShape(typeof address === 'string' && isAddress(address, { strict: false }), `${symbol}: contract_address`, url)
      assertShape(typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 36,
        `${symbol}: decimals`, url)
      // The list has no ticker. A symbol is the ticker and a "c" (AAPLc): it finds the backup price (ADR 0026), and a
      // missing logo's letter uses it.
      const stock = stocks.get(isin) ?? { isin, ticker: symbol.replace(/c$/, ''), name, versions: [] }
      stock.versions.push({
        issuer: 'coinbase', chainId, address, decimals, shares: 'erc8056', symbol, logo: issuerLogo(token.icon_url, 'coinbase'),
        minted: !!text(token.first_mint_date),
      })
      stocks.set(isin, stock)
    }
    const next = body.next_page_token
    if (next === undefined || next === '') {
      assertShape(stocks.size > 0, 'no token', url)
      return [...stocks.values()]
    }
    assertShape(typeof next === 'string', 'next_page_token', url)
    pageToken = next
  }
  assertShape(false, `more than ${MAX_PAGES} pages`, COINBASE_STOCK_LIST_URL)
}

const fetchers: Record<StockIssuer, () => Promise<Stock[]>> = {
  xstocks: fetchStockList,
  coinbase: fetchCoinbaseStockList,
  backed: async () => BACKED_STOCKS, // a fixed list: nothing to read, nothing that can fail
}

const cache = new LRUCache<StockIssuer, Stock[]>({
  max: Object.keys(fetchers).length,
  ttl: STOCK_LIST_CACHE_TTL_MS,
  ttlResolution: 0,
  // A failed refresh keeps and serves the last good list, and the next call tries again.
  allowStaleOnFetchRejection: true,
  noDeleteOnFetchRejection: true,
  fetchMethod: issuer => fetchers[issuer](),
})

/** For tests. */
export function clearStockListCache() {
  cache.clear()
}

/** An issuer's stock list, cached. Throws when it has never been read. */
export async function getStockList(issuer: StockIssuer): Promise<Stock[]> {
  const stocks = await cache.fetch(issuer)
  if (!stocks) throw new Error('stock list: no result')
  return stocks
}

/** These issuers' lists, merged by ISIN. Each fails on its own: `failed` are the ones never read. */
export async function getStockLists(issuers: StockIssuer[]): Promise<{ stocks: Stock[]; failed: StockIssuer[] }> {
  const lists = await Promise.allSettled(issuers.map(getStockList))
  const failed: StockIssuer[] = []
  lists.forEach((list, i) => {
    if (list.status === 'fulfilled') return
    console.error(`stock list failed (${issuers[i]}):`, (list.reason as Error).message.slice(0, 200))
    failed.push(issuers[i])
  })
  return { stocks: mergeStockLists(lists.flatMap(list => list.status === 'fulfilled' ? [list.value] : [])), failed }
}

/** ISIN → the xStock of that share, whose splits are announced (ADR 0026). null: the xStocks list was never read. */
export async function getXStocksByIsin(): Promise<Map<string, XStockVersion> | null> {
  const { stocks, failed } = await getStockLists(['xstocks'])
  if (failed.length) return null
  return new Map(stocks.flatMap(({ isin, versions }) => versions.flatMap(
    (version): [string, XStockVersion][] => version.issuer === 'xstocks' ? [[isin, version]] : [])))
}
