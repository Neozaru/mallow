import type { NextApiRequest, NextApiResponse } from 'next'
import { featureOff } from '@/lib/server/features'
import { rateLimited } from '@/lib/server/rateLimit'
import { getStockList } from '@/lib/server/stockList'
import type { StockListResponse, XStockVersion } from '@/lib/stocks'

/** The answer of this route. Exported for `yarn e2e:record`. Throws when the list has never been read. */
export async function readStockListing(): Promise<StockListResponse> {
  // xStocks only: Coinbase's stocks aren't in Explore yet (ADR 0019, code step 2).
  const listed = (await getStockList('xstocks')).flatMap(({ name, ticker, versions }) =>
    (versions as XStockVersion[]).map(({ address, symbol, logo }) => ({ address, symbol, name, ticker, logo })))
  // Reversed: the issuer's list looks newest first, so the first rows are its oldest listings (ADR 0018).
  return { stocks: listed.reverse() }
}

/** GET → every tokenized stock the issuer lists, without prices (ADR 0018). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'stocks')) return
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'stock-list')) return
  try {
    return res.status(200).json(await readStockListing())
  } catch (error) {
    console.error('stock list failed:', (error as Error).message.slice(0, 200))
    return res.status(502).json({ error: 'Could not load the stock list' })
  }
}
