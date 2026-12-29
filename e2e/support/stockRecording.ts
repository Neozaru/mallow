/** Parts of `yarn e2e:record` for tokenized stocks: live reads through the routes' own code. */
import { expect } from 'vitest'
import { getStockList } from '@/lib/server/stockList'
import { STOCK_PAGE_SIZE } from '@/lib/stocks'
import { readStockListing } from '@/pages/api/stocks/list'
import { readStockPrices } from '@/pages/api/stocks/prices'
import type { Recorded } from './recorded'

/** Explore's list is cut to this many stocks (about 1,500 live): three pages, enough for "Show more" and the search. */
const RECORDED_STOCKS = 3 * STOCK_PAGE_SIZE

/** The browser loads these from the issuer: the screenshots need the real images. */
export async function recordStockLogos(stocks: { symbol: string; logo: string | null }[], logos: Record<string, string>) {
  for (const { symbol, logo } of stocks) {
    expect(logo, `${symbol} has no logo`).toBeTruthy()
    const response = await fetch(logo!)
    expect(response.ok && response.headers.get('content-type'), `${symbol}: logo`).toBe('image/png')
    logos[logo!] = Buffer.from(await response.arrayBuffer()).toString('base64')
  }
}

/** The first rows of Explore's Stocks tab and their prices. Adds the logos of its first page to `logos`. */
export async function recordStockCatalog(logos: Record<string, string>): Promise<Recorded['stockCatalog']> {
  const stocks = (await readStockListing()).stocks.slice(0, RECORDED_STOCKS)
  const prices = await readStockPrices(stocks.map(s => s.address), await getStockList())
  expect(prices.failed, 'a stock price source is down').toEqual([])
  await recordStockLogos(stocks.slice(0, STOCK_PAGE_SIZE), logos)
  return { stocks, prices: prices.prices }
}
