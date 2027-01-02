import type { NextApiRequest, NextApiResponse } from 'next'
import { featureOff } from '@/lib/server/features'
import { rateLimited } from '@/lib/server/rateLimit'
import { getStockLists } from '@/lib/server/stockList'
import { stockVolume, stockVolumesPending } from '@/lib/server/stockVolumes'
import { exploreListing, sortByVolume, STOCK_ISSUERS, type StockListResponse } from '@/lib/stocks'

/** The answer of this route. Exported for `yarn e2e:record`. Throws when no list has ever been read. */
export async function readStockListing(): Promise<StockListResponse> {
  const { stocks, failed } = await getStockLists(STOCK_ISSUERS)
  if (failed.length === STOCK_ISSUERS.length) throw new Error('no stock list')
  const listed = exploreListing(stocks)
  // A list that was read but has no minted token is a changed answer, not an issuer without stocks.
  if (!failed.includes('coinbase') && !listed.some(stock => stock.issuer === 'coinbase')) failed.push('coinbase')
  const withVolume = listed.map(stock => ({ ...stock, volume24h: stockVolume(stock) }))
  return { stocks: sortByVolume(withVolume), failed, volumesPending: stockVolumesPending() }
}

/**
 * GET → every tokenized stock the issuers list, without prices (ADR 0018, 0019), with each token's 24h volume and the
 * most traded first (ADR 0027). The volumes are the ones already read: no request reads them.
 */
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
