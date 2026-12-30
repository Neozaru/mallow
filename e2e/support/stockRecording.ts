/** Parts of `yarn e2e:record` for tokenized stocks: live reads through the routes' own code. */
import { chunk } from 'lodash'
import { expect } from 'vitest'
import { STOCK_PAGE_SIZE, type StockToken } from '@/lib/stocks'
import { readStockListing } from '@/pages/api/stocks/list'
import { readStockPrices } from '@/pages/api/stocks/prices'
import type { Recorded } from './recorded'

/** Explore's list is cut to this many stocks (about 1,500 live): three pages, enough for "Show more" and the search. */
const RECORDED_STOCKS = 3 * STOCK_PAGE_SIZE

/** The first bytes of a PNG. Coinbase serves its logos as `binary/octet-stream`, so the type says nothing. */
const PNG = '89504e470d0a1a0a'

/** The browser loads these from the issuer: the screenshots need the real images. */
export async function recordStockLogos(stocks: { symbol: string; logo: string | null }[], logos: Record<string, string>) {
  for (const { symbol, logo } of stocks) {
    expect(logo, `${symbol} has no logo`).toBeTruthy()
    const response = await fetch(logo!)
    const image = Buffer.from(await response.arrayBuffer())
    expect(response.ok && image.subarray(0, 8).toString('hex'), `${symbol}: logo`).toBe(PNG)
    logos[logo!] = image.toString('base64')
  }
}

/** The first rows of Explore's Stocks tab and their prices. Adds the logos of its first page to `logos`. */
export async function recordStockCatalog(logos: Record<string, string>): Promise<Recorded['stockCatalog']> {
  const listing = await readStockListing()
  expect(listing.failed, 'a stock list is down').toEqual([])
  const stocks = listing.stocks.slice(0, RECORDED_STOCKS)
  const prices: Recorded['stockCatalog']['prices'] = {}
  // A page at a time, as the route takes them.
  for (const page of chunk(stocks, STOCK_PAGE_SIZE)) {
    const answer = await readStockPrices(page.map(({ chainId, address }) => ({ chainId, address }) as StockToken))
    expect(answer.failed, 'a stock price source is down').toEqual([])
    Object.assign(prices, answer.prices)
  }
  await recordStockLogos(stocks.slice(0, STOCK_PAGE_SIZE), logos)
  return { stocks, prices }
}
