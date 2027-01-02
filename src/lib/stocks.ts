/** Tokenized stocks (ADR 0017, 0018, 0019): the shapes and rules of the stock routes. No server import: the browser can use it. */
import { arbitrum, avalanche, base, gnosis, mainnet, polygon, sonic } from 'viem/chains'

export type StockIssuer = 'xstocks' | 'coinbase' | 'backed'

/** The chains stocks are on. */
export const STOCK_CHAIN_NAMES: Record<string, string> = {
  solana: 'Solana', [base.id]: 'Base', [mainnet.id]: 'Ethereum', [arbitrum.id]: 'Arbitrum', [gnosis.id]: 'Gnosis',
  [polygon.id]: 'Polygon', [avalanche.id]: 'Avalanche', [sonic.id]: 'Sonic',
}

type VersionBase = {
  symbol: string;
  /** An https address on the issuer's own host, null when its list has none. The browser loads it from there. */
  logo: string | null;
}
export type XStockVersion = VersionBase & { issuer: 'xstocks'; chainId: 'solana'; address: SolanaAddress }
/**
 * `decimals`: of the token, from the issuer's list. `shares`: how shares come from a balance (ADR 0019).
 * `erc8056`: balanceOf × uiMultiplier(). `minted`: the list gives a first mint date, so someone can hold it.
 */
export type CoinbaseStockVersion = VersionBase &
  { issuer: 'coinbase'; chainId: number; address: EvmAddressInternal; decimals: number; shares: 'erc8056'; minted: boolean }
/**
 * A Backed bToken (issue #116), from the fixed list of `lib/server/backedStocks`. `shares`: `rebasing`, the balance is
 * already in shares; `erc4626`, a wrapped one, converted by its own `convertToAssets`.
 */
export type BackedStockVersion = VersionBase & {
  issuer: 'backed';
  chainId: number;
  address: EvmAddressInternal;
  decimals: number;
  shares: 'rebasing' | 'erc4626';
  /** The bToken whose price per share values it (itself when not wrapped). */
  quoteSymbol: string;
  /** The xStock that replaces it, null when the issuer lists none of the same ISIN. */
  replacedBy: string | null;
}
export type EvmStockVersion = CoinbaseStockVersion | BackedStockVersion
export type StockVersion = XStockVersion | EvmStockVersion
/** `isin`: of the underlying share, the same across issuers. */
export type Stock = { isin: string; ticker: string; name: string; versions: StockVersion[] }

export type StockPrice = {
  price: number | null; // USD per share; in a `Quote`, per share or per token (`Quote.per`)
  /** `coingecko`: not this token's own price but the backup (ADR 0026). */
  priceSource: 'jupiter' | 'issuer' | 'defillama' | 'dexscreener' | 'coingecko' | null;
  change24h: number | null; // of the price, decimal fraction (-0.01 = -1 %)
  /** `change24h` is not this token's own but CoinGecko's for the same share (ADR 0026). */
  changeFromBackup?: boolean;
}

/** A source's price, and what it is per (ADR 0019): xStocks' and bTokens' are per share, Coinbase's per token. */
export type Quote = StockPrice & { per: 'token' | 'share' }
/** Legal and share class words, which one source writes and another leaves out. */
const NAME_NOISE = new Set([
  'inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'ltd', 'limited', 'plc', 'sa', 'ag', 'nv', 'se',
  'holdings', 'holding', 'group', 'the', 'com', 'class', 'a', 'b', 'c', 'common', 'ordinary', 'stock', 'shares', 'adr',
])
const nameWords = (name: string) =>
  name.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(word => word && !NAME_NOISE.has(word))

/**
 * Whether two sources name the same company under one ticker (ADR 0026): the words of one name start the other's,
 * legal words aside ("Coinbase" and "Coinbase Global"). A name written otherwise doesn't match: no backup price is
 * better than another company's.
 */
export function sameCompany(one: string, other: string): boolean {
  const [short, long] = [nameWords(one), nameWords(other)].sort((a, b) => a.length - b.length)
  return short.length > 0 && short.every((word, i) => word === long[i])
}

/** `tokens`: balance / 10^decimals. `shares`: with dividends and splits. */
export type Holding = { tokens: number; shares: number }

/**
 * A holding's USD value, and its price per share. A price per token is multiplied by tokens and a price per share by
 * shares, so the multiplier is never counted twice.
 */
export function valueHolding({ tokens, shares }: Holding, { price, per }: Quote): { value: number | null; price: number | null } {
  if (price === null) return { value: null, price: null }
  if (per === 'share') return { value: shares * price, price }
  const value = tokens * price
  return { value, price: value / shares }
}

/** One token held, summed over the wallets. */
export type StockRow = StockVersion & Omit<Stock, 'versions'> & StockPrice & {
  amount: number; // shares, so dividends and splits are included
  value: number | null; // USD, null without a price
  holders: WalletAddress[]; // the wallets that hold it, in the order asked
}

/** A wallet with something that couldn't be read on this chain. */
export type FailedStockWallet = { address: WalletAddress; chainId: number | 'solana' }

export type StocksResponse = {
  stocks: StockRow[];
  /**
   * What the answer may be missing. `lists`: the issuers whose stock list couldn't be read, so nothing is known of
   * their stocks.
   */
  failures: { lists: StockIssuer[]; wallets: FailedStockWallet[]; prices: string[] /* symbols */ };
  fetchedAt: number;
}

type ListedKeys = 'issuer' | 'chainId' | 'address' | 'symbol' | 'logo'
/** One token of the Explore list (ADR 0018, 0019), without its price. */
export type ListedStock = Pick<Stock, 'name' | 'ticker'> &
  (Pick<XStockVersion, ListedKeys> | Pick<CoinbaseStockVersion, ListedKeys>)
/** `volume24h`: USD of this token traded on its chain in the last 24 h (issue #173), null when not known. */
export type ExploreStock = ListedStock & { volume24h: number | null }
/**
 * `GET /api/stocks/list`, the most traded first (ADR 0027). `failed`: the issuers whose list couldn't be read.
 * `volumesPending`: the server hasn't read the volumes yet, ask again soon.
 */
export type StockListResponse = { stocks: ExploreStock[]; failed: StockIssuer[]; volumesPending: boolean }

/** A token as `POST /api/stocks/prices` takes it. */
export type StockToken = { chainId: 'solana'; address: SolanaAddress } | { chainId: number; address: EvmAddressInternal }
/** `chainId:address`: how that route answers. */
export const stockKey = ({ chainId, address }: StockToken) => `${chainId}:${address}`
/**
 * `POST /api/stocks/prices`: USD per share, by `stockKey`. `failed`: keys without a price because a read failed, not
 * because there is none.
 */
export type StockPricesResponse = { prices: Record<string, StockPrice>; failed: string[] }

const compactUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' })

/** "$1.9M", "$42K". Not known: "—", never "$0". */
export function formatVolume(usd: number | null): string {
  if (!usd) return '—'
  return usd < 1 ? '<$1' : compactUsd.format(usd)
}

/** Rows Explore shows at a time, and the most tokens a price request takes: it bounds the issuer's calls (ADR 0018). */
export const STOCK_PAGE_SIZE = 10

/** The first one that has a stock names it. */
export const STOCK_ISSUERS: StockIssuer[] = ['xstocks', 'coinbase']

/** One stock per ISIN, with the versions of every list. The first list that has it names it. */
export function mergeStockLists(lists: Stock[][]): Stock[] {
  const byIsin = new Map<string, Stock>()
  for (const stock of lists.flat()) {
    const known = byIsin.get(stock.isin)
    byIsin.set(stock.isin, known ? { ...known, versions: [...known.versions, ...stock.versions] } : stock)
  }
  return [...byIsin.values()]
}

/**
 * Explore's order before the volumes (`sortByVolume`), from the merged lists: the xStocks list reversed (ADR 0018),
 * each Coinbase token right after the xStock of the same ISIN, then the Coinbase-only ones (ADR 0019). Only minted
 * Coinbase tokens: nobody holds the others.
 */
export function exploreListing(stocks: Stock[]): ListedStock[] {
  const isXStock = (stock: Stock) => stock.versions.some(version => version.issuer === 'xstocks')
  return [...stocks.filter(isXStock).reverse(), ...stocks.filter(stock => !isXStock(stock))]
    .flatMap(({ name, ticker, versions }) => versions
      .filter(version => version.issuer !== 'coinbase' || version.minted)
      .map(({ issuer, chainId, address, symbol, logo }) =>
        ({ issuer, chainId, address, symbol, name, ticker, logo }) as ListedStock))
}

/** The highest 24h volume first (ADR 0027). Those without one follow, in the order they came. */
export function sortByVolume<T extends Pick<ExploreStock, 'volume24h'>>(stocks: T[]): T[] {
  return [...stocks].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
}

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
  for (const { value, change24h } of rows) {
    if (value !== null) total = (total ?? 0) + value
    if (value === null || change24h === null) continue
    const before = value / (1 + change24h)
    change = (change ?? 0) + value - before
    previous += before
  }
  return { total, change, changeRatio: change === null ? null : change / previous }
}

/** `held` and `failed`: the tab opens. A failed read is never "no stocks". */
export type StocksStatus = 'loading' | 'empty' | 'held' | 'failed'

export function stocksStatus({ hasWallet, isPending, isError, answer }: {
  hasWallet: boolean;
  isPending: boolean;
  isError: boolean;
  answer?: StocksResponse;
}): StocksStatus {
  if (!hasWallet) return 'empty'
  if (isPending) return 'loading'
  if (isError || !answer || answer.failures.lists.length || answer.failures.wallets.length) return 'failed'
  return answer.stocks.length ? 'held' : 'empty'
}

const LIST_NAMES: Record<StockIssuer, string> =
  { xstocks: 'xStocks list', coinbase: 'Coinbase stocks list', backed: 'Backed bTokens list' }

/** One name per wallet. An EVM wallet is read chain by chain: its name says which failed. */
function walletNames(wallets: FailedStockWallet[]): string[] {
  const byAddress = new Map<WalletAddress, (number | 'solana')[]>()
  for (const { address, chainId } of wallets) byAddress.set(address, [...(byAddress.get(address) ?? []), chainId])
  return [...byAddress].map(([address, chainIds]) => address.startsWith('0x')
    ? `wallet ${address.slice(0, 6)}...${address.slice(-4)} (${chainIds.map(id => STOCK_CHAIN_NAMES[id]).join(', ')})`
    : `wallet ${address.slice(0, 5)}...${address.slice(-4)}`)
}

/** What the warning names. */
export function failedStockSources({ lists, wallets, prices }: StocksResponse['failures']): string[] {
  return [
    ...lists.map(issuer => LIST_NAMES[issuer]),
    ...walletNames(wallets),
    // The same token can lack a price on several chains: named once.
    ...[...new Set(prices)].map(symbol => `price of ${symbol}`),
  ]
}
