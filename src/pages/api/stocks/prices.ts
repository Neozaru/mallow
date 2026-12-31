import type { NextApiRequest, NextApiResponse } from 'next'
import mallowConfig from '@/mallow.config'
import { readUiMultipliers, sharesPerToken } from '@/lib/server/evmStockBalances'
import { featureOff } from '@/lib/server/features'
import { rateLimited } from '@/lib/server/rateLimit'
import { getStockLists, getXStocksByIsin } from '@/lib/server/stockList'
import { getCoinbaseStockPrices, getStockPrices, NO_PRICE } from '@/lib/server/stockPrices'
import { BadRequestError, parseAddress, parseArray, parseSolanaAddress } from '@/lib/server/validate'
import {
  STOCK_PAGE_SIZE, stockKey, valueHolding, withXStockChange, type CoinbaseStockVersion, type StockIssuer,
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

type Priced = Record<string, { price: StockPrice; failed: boolean }>

/** xStocks: their sources price per share (ADR 0017). `changeOnly`: see getStockPrices. */
async function priceXStocks(tokens: { key: string; version: XStockVersion }[], changeOnly: XStockVersion[]) {
  const { prices, failed } = await getStockPrices(tokens.map(({ version }) => version), { changeOnly })
  const priced: Priced = Object.fromEntries(tokens.map(({ key, version: { address } }) =>
    [key, { price: prices.get(address)!, failed: failed.has(address) }]))
  return { priced, prices }
}

/**
 * Coinbase: its sources price per token, so a price per share needs the token's multiplier (ADR 0019). Without it there
 * is no price, never the price of a token.
 */
async function priceCoinbase(tokens: { key: string; version: CoinbaseStockVersion }[]): Promise<Priced> {
  const { prices, failed } = await getCoinbaseStockPrices(tokens.map(({ version }) => version))
  const priced = tokens.filter(({ version }) => prices.get(version.address)!.price !== null)
  const multipliers = await readUiMultipliers(
    mallowConfig.stockIssuers.coinbase.chainId, priced.map(({ version }) => version.address))
  const multiplierOf = new Map(priced.map(({ version }, i) => [version.address, multipliers[i]]))
  return Object.fromEntries(tokens.map(({ key, version: { address } }) => {
    const { per, ...quote } = prices.get(address)!
    if (quote.price === null) return [key, { price: quote, failed: failed.has(address) }]
    const multiplier = multiplierOf.get(address)
    if (!multiplier) return [key, { price: NO_PRICE, failed: true }]
    // One token holds `multiplier` shares.
    const { price } = valueHolding({ tokens: 1, shares: sharesPerToken(multiplier) }, { ...quote, per })
    return [key, { price: { ...quote, price }, failed: false }]
  }))
}

/**
 * The answer of this route. Exported for `yarn e2e:record`. Only tokens of the issuers' lists are priced: this is not a
 * price proxy.
 */
export async function readStockPrices(asked: StockToken[]): Promise<StockPricesResponse> {
  const issuers = [...new Set(asked.map(issuerOf))]
  const lists = await getStockLists(issuers)
  if (issuers.length && lists.failed.length === issuers.length) throw new NoStockListError()

  const mints = new Map<SolanaAddress, XStockVersion>()
  // By lowercase address: EVM ones ignore case. With the ISIN of the share.
  const contracts = new Map<string, { isin: string; version: CoinbaseStockVersion }>()
  for (const { isin, versions } of lists.stocks) {
    for (const version of versions) {
      if (version.issuer === 'xstocks') mints.set(version.address, version)
      else if (version.issuer === 'coinbase') contracts.set(version.address.toLowerCase(), { isin, version })
    }
  }

  const xstocks: { key: string; version: XStockVersion }[] = []
  const coinbase: { key: string; isin: string; version: CoinbaseStockVersion }[] = []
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
      const listed = contracts.get(token.address.toLowerCase())
      if (!listed) throw new BadRequestError('Not a listed stock')
      coinbase.push({ key, ...listed })
    }
  }

  // ADR 0025: a Coinbase token without a 24h change takes the one of the xStock of the same share.
  const byIsin = coinbase.length ? await getXStocksByIsin() : new Map<string, XStockVersion>()
  const [solana, basePrices] = await Promise.all([
    priceXStocks(xstocks, coinbase.flatMap(({ isin }) => byIsin.get(isin) ?? [])),
    priceCoinbase(coinbase),
  ])
  for (const { key, isin } of coinbase) {
    const xStock = byIsin.get(isin)
    basePrices[key].price = withXStockChange(basePrices[key].price, xStock && solana.prices.get(xStock.address))
  }
  const priced: Priced = {
    ...solana.priced,
    ...basePrices,
    ...Object.fromEntries(unread.map(key => [key, { price: NO_PRICE, failed: true }])),
  }
  return {
    prices: Object.fromEntries(Object.entries(priced).map(([key, { price }]) => [key, price])),
    failed: asked.map(stockKey).filter(key => priced[key].failed),
  }
}

/**
 * POST { tokens: { chainId, address }[] } (at most 10) → the USD price per share and 24h change of these stocks, by
 * `chainId:address` (ADR 0018, 0019).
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
