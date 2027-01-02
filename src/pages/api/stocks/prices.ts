import type { NextApiRequest, NextApiResponse } from 'next'
import mallowConfig from '@/mallow.config'
import { readUiMultipliers, sharesPerToken } from '@/lib/server/evmStockBalances'
import { featureOff } from '@/lib/server/features'
import { rateLimited } from '@/lib/server/rateLimit'
import { hasBackup, splitSymbolOf, withBackup, type Quoted } from '@/lib/server/stockBackup'
import { getStockLists, getXStocksByIsin } from '@/lib/server/stockList'
import { getCoinbaseStockPrices, getStockPrices, NO_PRICE } from '@/lib/server/stockPrices'
import { getStockVolumes } from '@/lib/server/stockVolumes'
import { BadRequestError, parseAddress, parseArray, parseSolanaAddress } from '@/lib/server/validate'
import {
  STOCK_PAGE_SIZE, stockKey, valueHolding, type CoinbaseStockVersion, type Quote, type Stock, type StockIssuer,
  type StockPrice, type StockPricesResponse, type StockToken, type XStockVersion,
} from '@/lib/stocks'

/** None of the lists these tokens are in has ever been read: nothing says they are stocks. */
class NoStockListError extends Error {}

const issuerOf = ({ chainId }: StockToken): StockIssuer => chainId === 'solana' ? 'xstocks' : 'coinbase'

function parseToken(value: unknown): StockToken {
  const { chainId, address } = (value ?? {}) as { chainId?: unknown; address?: unknown }
  if (chainId === 'solana') return { chainId, address: parseSolanaAddress(address, 'token address') }
  if (chainId === mallowConfig.stockIssuers.coinbase.chainId) {
    return { chainId: mallowConfig.stockIssuers.coinbase.chainId, address: parseAddress(address, 'token address') }
  }
  throw new BadRequestError('Invalid token chain')
}

/** A listed token, with what names its share. */
type Listed<V> = V & Pick<Stock, 'isin' | 'ticker' | 'name'>
type Asked<V> = { key: string; version: Listed<V> }
type Priced = Quoted & { key: string }

/** xStocks: their sources price per share (ADR 0017). */
async function priceXStocks(tokens: Asked<XStockVersion>[]): Promise<Priced[]> {
  const { prices, failed } = await getStockPrices(
    tokens.map(({ version }) => version), { hasBackup: version => hasBackup(version, version.symbol) })
  return tokens.map(({ key, version }) => ({
    key, stock: version, splitSymbol: version.symbol,
    quote: { ...prices.get(version.address)!, per: 'share' }, failed: failed.has(version.address),
  }))
}

/**
 * Coinbase: its sources price per token, so a price per share needs the token's multiplier (ADR 0019). Without it there
 * is no price of the token's own, never the price of a token.
 */
async function priceCoinbase(
  tokens: Asked<CoinbaseStockVersion>[], byIsin: Map<string, XStockVersion> | null,
): Promise<Priced[]> {
  const { prices, failed } = await getCoinbaseStockPrices(
    tokens.map(({ version }) => version),
    { hasBackup: version => hasBackup(version, splitSymbolOf(byIsin, version.isin)) })
  const priced = tokens.filter(({ version }) => prices.get(version.address)!.price !== null)
  const multipliers = await readUiMultipliers(
    mallowConfig.stockIssuers.coinbase.chainId, priced.map(({ version }) => version.address))
  const multiplierOf = new Map(priced.map(({ version }, i) => [version.address, multipliers[i]]))
  return tokens.map(({ key, version }) => {
    const asked = { key, stock: version, splitSymbol: splitSymbolOf(byIsin, version.isin) }
    const own = prices.get(version.address)!
    const noPrice: Quote = { ...NO_PRICE, per: 'share' }
    if (own.price === null) return { ...asked, quote: noPrice, failed: failed.has(version.address) }
    const multiplier = multiplierOf.get(version.address)
    if (!multiplier) return { ...asked, quote: noPrice, failed: true }
    // One token holds `multiplier` shares.
    const { price } = valueHolding({ tokens: 1, shares: sharesPerToken(multiplier) }, own)
    return { ...asked, quote: { ...own, price, per: 'share' }, failed: false }
  })
}

/**
 * The answer of this route. Exported for `yarn e2e:record`. Only tokens of the issuers' lists are priced: this is not a
 * price proxy.
 */
export async function readStockPrices(asked: StockToken[]): Promise<StockPricesResponse> {
  const issuers = [...new Set(asked.map(issuerOf))]
  const lists = await getStockLists(issuers)
  if (issuers.length && lists.failed.length === issuers.length) throw new NoStockListError()

  const mints = new Map<SolanaAddress, Listed<XStockVersion>>()
  // By lowercase address: EVM ones ignore case.
  const contracts = new Map<string, Listed<CoinbaseStockVersion>>()
  for (const { isin, ticker, name, versions } of lists.stocks) {
    const share = { isin, ticker, name }
    for (const version of versions) {
      if (version.issuer === 'xstocks') mints.set(version.address, { ...version, ...share })
      else if (version.issuer === 'coinbase') contracts.set(version.address.toLowerCase(), { ...version, ...share })
    }
  }

  const xstocks: Asked<XStockVersion>[] = []
  const coinbase: Asked<CoinbaseStockVersion>[] = []
  const unread: string[] = [] // their list couldn't be read
  for (const token of asked) {
    const key = stockKey(token)
    if (lists.failed.includes(issuerOf(token))) {
      unread.push(key)
      continue
    }
    if (token.chainId === 'solana') {
      const version = mints.get(token.address as SolanaAddress)
      if (!version) throw new BadRequestError('Not a listed stock')
      xstocks.push({ key, version })
    } else {
      const version = contracts.get(token.address.toLowerCase())
      if (!version) throw new BadRequestError('Not a listed stock')
      coinbase.push({ key, version })
    }
  }

  // A split of a Coinbase stock is announced for the xStock of the same share (ADR 0026).
  const byIsin = coinbase.length ? await getXStocksByIsin() : null
  const listed = [...xstocks, ...coinbase]
  // The xStocks from the first one asked on, in Explore's order (the issuer's list reversed).
  const order = [...mints.values()].reverse()
  const next = xstocks.length ? order.slice(order.indexOf(xstocks[0].version)) : []
  // Read side by side: the volume never fails the answer, and barely delays it.
  const [priced, volumeList] = await Promise.all([
    Promise.all([priceXStocks(xstocks), priceCoinbase(coinbase, byIsin)]),
    getStockVolumes(listed.map(({ version }) => version), next),
  ])
  const own = priced.flat()
  const quotes = await withBackup(own)

  const prices: Record<string, StockPrice> = Object.fromEntries(unread.map(key => [key, NO_PRICE]))
  const failed = new Set(unread)
  own.forEach(({ key }, i) => {
    const { price, priceSource, change24h, changeFromBackup } = quotes[i].quote
    prices[key] = { price, priceSource, change24h, changeFromBackup }
    if (quotes[i].failed) failed.add(key)
  })
  const volumes = Object.fromEntries(listed.flatMap(({ key }, i) => {
    const volume = volumeList[i]
    return volume === null ? [] : [[key, volume]]
  }))
  return { prices, failed: asked.map(stockKey).filter(key => failed.has(key)), volumes }
}

/**
 * POST { tokens: { chainId, address }[] } (at most 10) → the USD price per share and 24h change of these stocks, by
 * `chainId:address` (ADR 0018, 0019), and the USD volume of each token in the last 24 h (issue #173).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'stocks')) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const tokens = parseArray(req.body?.tokens, 'tokens', STOCK_PAGE_SIZE).map(parseToken)
    // Weighted by the number of tokens (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'stock-prices', Math.max(1, tokens.length))) return
    // A token sent twice is priced once.
    const unique = [...new Map(tokens.map(token => [stockKey(token), token])).values()]
    return res.status(200).json(await readStockPrices(unique))
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    if (error instanceof NoStockListError) {
      return res.status(502).json({ error: 'Could not load the stock list' })
    }
    console.error('stock prices error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
