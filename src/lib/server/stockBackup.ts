/**
 * The order of a stock's price and 24h change (ADR 0026): the token's own, else CoinGecko's for the same share (marked
 * `*` in the app), else none. Server only.
 */
import type { Quote } from '@/lib/stocks'
import { coinGeckoPrice, loadCoinGecko, watchStocks, type StockName } from './coingeckoStocks'
import { splitNear } from './stockPrices'

/** Whether a stock has a backup price already read: then an expired own price isn't waited for. */
export const hasBackup = (stock: StockName) => !!coinGeckoPrice(stock)

export type Quoted = {
  stock: StockName;
  /** The symbol the issuer's corporate actions name. None: the issuer lists no xStock of the share to ask about. */
  splitSymbol?: string;
  quote: Quote;
  /** No price because a read failed. */
  failed: boolean;
}

/**
 * These quotes, in the same order, with CoinGecko's price and change where a stock's own is missing. Never per token:
 * the backup is per share. Not near a split, nor when splits can't be checked.
 */
export async function withBackup(stocks: Quoted[]): Promise<Pick<Quoted, 'quote' | 'failed'>[]> {
  watchStocks(stocks.map(({ stock }) => stock))
  const lacks = ({ quote }: Quoted) => quote.price === null || quote.change24h === null
  await loadCoinGecko(stocks.filter(lacks).map(({ stock }) => stock.ticker))

  return Promise.all(stocks.map(async item => {
    const { stock, splitSymbol, quote, failed } = item
    if (!lacks(item)) return { quote, failed }
    const backup = coinGeckoPrice(stock)
    if (backup === undefined) return { quote, failed: failed || quote.price === null }
    if (!backup || (splitSymbol && await splitNear(splitSymbol) !== false)) return { quote, failed }
    const changeFromBackup = backup.change24h !== null
    if (quote.price === null) return { quote: { ...backup, changeFromBackup, per: 'share' as const }, failed: false }
    if (!changeFromBackup) return { quote, failed }
    return { quote: { ...quote, change24h: backup.change24h, changeFromBackup }, failed }
  }))
}
