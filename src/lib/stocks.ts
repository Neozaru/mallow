/** Tokenized stocks (ADR 0017): the shapes and rules of `POST /api/stocks`. No server import: the browser can use it. */

export type StockVersion = { issuer: 'xstocks'; chain: 'solana'; address: SolanaAddress; symbol: string }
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

const MIN_HELD_VALUE_USD = 1
const MIN_HELD_AMOUNT_WITHOUT_PRICE = 0.001

/** Dust is not a held stock, as small balances are hidden in the Stable tab. */
export function isHeld({ amount, value }: Pick<StockRow, 'amount' | 'value'>): boolean {
  return value === null ? amount >= MIN_HELD_AMOUNT_WITHOUT_PRICE : value >= MIN_HELD_VALUE_USD
}
