import type { NextApiRequest, NextApiResponse } from 'next'
import { featureOff } from '@/lib/server/features'
import { rateLimited } from '@/lib/server/rateLimit'
import { getStockList } from '@/lib/server/stockList'
import { getStockPrices } from '@/lib/server/stockPrices'
import { BadRequestError, parseArray, parseSolanaAddress } from '@/lib/server/validate'
import { STOCK_PAGE_SIZE, type Stock, type StockPricesResponse, type XStockVersion } from '@/lib/stocks'

/**
 * The answer of this route. Exported for `yarn e2e:record`. Only mints of the issuer's list are priced: this is not a
 * price proxy.
 */
export async function readStockPrices(mints: SolanaAddress[], list: Stock[]): Promise<StockPricesResponse> {
  const symbols = new Map(list.flatMap(({ versions }) => (versions as XStockVersion[]).map(v => [v.address, v.symbol] as const)))
  const tokens = mints.map(address => {
    const symbol = symbols.get(address)
    if (!symbol) throw new BadRequestError('Not a listed stock')
    return { address, symbol }
  })
  const { prices, failed } = await getStockPrices(tokens)
  return { prices: Object.fromEntries(prices), failed: tokens.filter(t => failed.has(t.address)).map(t => t.symbol) }
}

/** POST { mints: SolanaAddress[] } (at most 10) → the USD price per share and 24h change of these stocks (ADR 0018). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'stocks')) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const mints = parseArray(req.body?.mints, 'mints', STOCK_PAGE_SIZE).map(m => parseSolanaAddress(m, 'mint'))
    // Weighted by the number of tokens (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'stock-prices', Math.max(1, mints.length))) return
    let list: Stock[]
    try {
      list = await getStockList('xstocks')
    } catch (error) {
      console.error('stock list failed:', (error as Error).message.slice(0, 200))
      return res.status(502).json({ error: 'Could not load the stock list' })
    }
    return res.status(200).json(await readStockPrices([...new Set(mints)], list))
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('stock prices error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
