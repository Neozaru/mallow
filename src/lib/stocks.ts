/** Tokenized stocks (ADR 0017, 0018): the shapes and rules of the stock routes. No server import: the browser can use it. */

export type StockVersion = {
  issuer: 'xstocks'; chain: 'solana'; address: SolanaAddress; symbol: string;
  /** An https address on the issuer's own host, null when its list has none. The browser loads it from there. */
  logo: string | null;
}
/** `isin`: of the underlying share, the same across issuers. */
export type Stock = { isin: string; ticker: string; name: string; versions: StockVersion[] }

export type StockPrice = {
  price: number | null; // USD per share
  priceSource: 'jupiter' | 'issuer' | null;
  change24h: number | null; // of the price, decimal fraction (-0.01 = -1 %)
}

/** One token held, summed over the wallets. */
export type StockRow = StockVersion & Omit<Stock, 'versions'> & StockPrice & {
  amount: number; // shares: the RPC's `uiAmount`, so dividends and splits are included
  value: number | null; // USD, null without a price
}

export type StocksResponse = {
  stocks: StockRow[];
  /** What the answer may be missing. `list`: the stock list couldn't be read, so nothing is known. */
  failures: { list: boolean; wallets: SolanaAddress[]; prices: string[] /* symbols */ };
  fetchedAt: number;
}

/** One xStock of the Explore list (ADR 0018), without its price. */
export type ListedStock = Pick<StockVersion, 'address' | 'symbol' | 'logo'> & Pick<Stock, 'name' | 'ticker'>
/** `GET /api/stocks/list`. */
export type StockListResponse = { stocks: ListedStock[] }
/** `POST /api/stocks/prices`. `failed`: symbols without a price because a read failed, not because there is none. */
export type StockPricesResponse = { prices: Record<string, StockPrice>; failed: string[] }

/** Rows Explore shows at a time, and the most mints a price request takes: it bounds the issuer's calls (ADR 0018). */
export const STOCK_PAGE_SIZE = 10

/** By name or symbol, ignoring case. An empty search matches everything. */
export function searchStocks<T extends Pick<ListedStock, 'name' | 'symbol'>>(stocks: T[], search: string): T[] {
  const text = search.trim().toLocaleLowerCase()
  if (!text) return stocks
  return stocks.filter(stock => [stock.name, stock.symbol].some(value => value.toLocaleLowerCase().includes(text)))
}

const MIN_HELD_VALUE_USD = 1
const MIN_HELD_AMOUNT_WITHOUT_PRICE = 0.001

/** Dust is not a held stock, as small balances are hidden in the Stable tab. */
export function isHeld({ amount, value }: Pick<StockRow, 'amount' | 'value'>): boolean {
  return value === null ? amount >= MIN_HELD_AMOUNT_WITHOUT_PRICE : value >= MIN_HELD_VALUE_USD
}

/**
 * The tab's total and 24h change, in USD. `total` and `change` are null when no row has one. A row without a price is in
 * neither, one without a change only in the total.
 */
export function stockTotals(rows: Pick<StockRow, 'value' | 'change24h'>[]) {
  let total: number | null = null
  let change: number | null = null
  let previous = 0 // value 24h ago of the rows that have a change
  let withoutChange = 0
  for (const { value, change24h } of rows) {
    if (value !== null) total = (total ?? 0) + value
    if (value === null || change24h === null) {
      withoutChange++
      continue
    }
    const before = value / (1 + change24h)
    change = (change ?? 0) + value - before
    previous += before
  }
  return { total, change, changeRatio: change === null ? null : change / previous, withoutChange }
}

/** `held` and `failed`: the tab opens. A failed read is never "no stocks". */
export type StocksStatus = 'loading' | 'empty' | 'held' | 'failed'

export function stocksStatus({ hasSolanaWallet, isPending, isError, answer }: {
  hasSolanaWallet: boolean;
  isPending: boolean;
  isError: boolean;
  answer?: StocksResponse;
}): StocksStatus {
  if (!hasSolanaWallet) return 'empty'
  if (isPending) return 'loading'
  if (isError || !answer || answer.failures.list || answer.failures.wallets.length) return 'failed'
  return answer.stocks.length ? 'held' : 'empty'
}

/** What the warning names. */
export function failedStockSources({ list, wallets, prices }: StocksResponse['failures']): string[] {
  return [
    ...(list ? ['xStocks list'] : []),
    ...wallets.map(address => `wallet ${address.slice(0, 5)}...${address.slice(-4)}`),
    ...prices.map(symbol => `price of ${symbol}`),
  ]
}
