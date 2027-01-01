/**
 * The order of a stock's price and 24h change (ADR 0026): the token's own, else CoinGecko's for the same share (marked
 * `*` in the app), else none. Server only.
 */
import type { Quote, XStockVersion } from '@/lib/stocks'
import { coinGeckoPrice, loadCoinGecko, watchStocks, type StockName } from './coingeckoStocks'
import { splitNear } from './stockPrices'

/**
 * The symbol the issuer's corporate actions name, to check a split. null: the issuer lists no xStock of the share, so
 * there is nothing to ask. undefined: its list was never read, so splits can't be checked.
 */
export type SplitSymbol = string | null | undefined

/** For a Coinbase stock: the symbol of the xStock of the same share. `xstocks`: by ISIN, null when never read. */
export const splitSymbolOf = (xstocks: Map<string, XStockVersion> | null, isin: string): SplitSymbol =>
  xstocks ? xstocks.get(isin)?.symbol ?? null : undefined

/** Not near a split, nor when splits can't be checked. */
const splitAllows = async (symbol: SplitSymbol) =>
  symbol === null || (symbol !== undefined && await splitNear(symbol) === false)

/** Whether a backup price already read may be shown for this stock: only then is an expired own price not waited for. */
export const hasBackup = async (stock: StockName, splitSymbol: SplitSymbol) =>
  !!coinGeckoPrice(stock) && splitAllows(splitSymbol)

export type Quoted = {
  stock: StockName;
  splitSymbol: SplitSymbol;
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
    if (!backup || !await splitAllows(splitSymbol)) return { quote, failed }
    const changeFromBackup = backup.change24h !== null
    if (quote.price === null) return { quote: { ...backup, changeFromBackup, per: 'share' as const }, failed: false }
    if (!changeFromBackup) return { quote, failed }
    return { quote: { ...quote, change24h: backup.change24h, changeFromBackup }, failed }
  }))
}
