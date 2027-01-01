/**
 * The backup price of a stock (ADR 0026): CoinGecko's price and 24h change of the tokenized stock, combined over its
 * issuers, in USD **per share**. Found by ticker, and taken only when the name matches too.
 * https://docs.coingecko.com/demo/reference/rwas-markets. Server only, read-only.
 *
 * Kept in memory only: CoinGecko's terms (https://www.coingecko.com/en/api_terms) ask for stored data to be encrypted,
 * and for a refresh at least every 24 h. Never in the database.
 *
 * With `COINGECKO_API_KEY` (free Demo key) one call every few minutes refreshes the popular stocks and the ones
 * recently held or viewed. Without it there is no scheduled call, as CoinGecko asks of keyless use: a stock is read
 * when a visitor needs its backup price.
 */
import { LRUCache } from 'lru-cache'
import { assertShape, type AdapterError } from '@/adapters/errors'
import { fetchJson } from '@/adapters/fetchJson'
import { sameCompany, type StockPrice } from '@/lib/stocks'
import { isFeatureOn } from './features'
import {
  COINGECKO_MAX_AGE_MS, COINGECKO_MAX_BACKOFF_MS, COINGECKO_REFRESH_INTERVAL_MS, SHORT_CACHE_TTL_MS,
  STOCK_SOURCE_TIMEOUT_MS, STOCK_WATCH_MAX, STOCK_WATCH_TTL_MS,
} from './limits'
import { processState } from './processState'

export const COINGECKO_STOCKS_URL = 'https://api.coingecko.com/api/v3/rwas/markets'
/** The most a call answers, and so the most tickers it asks. */
const PER_CALL = 250

/** Always in the background refresh. */
export const POPULAR_TICKERS = [
  'aapl', 'amd', 'amzn', 'avgo', 'bmnr', 'brk.b', 'coin', 'cost', 'crcl', 'gld', 'gme', 'googl', 'hood', 'intc', 'ivv',
  'jpm', 'ko', 'lly', 'ma', 'mcd', 'meta', 'msft', 'mstr', 'mu', 'nbis', 'nflx', 'nvda', 'orcl', 'pltr', 'qqq', 'sgov',
  'sndk', 'spy', 'strc', 'tqqq', 'tsla', 'unh', 'v', 'wmt', 'xom',
]

export type StockName = { ticker: string; name: string }

/**
 * One company or fund under this ticker, written two ways: as an issuer does, then as CoinGecko does. Both have to
 * match. From the two lists, read 2027-01-01 (`yarn test:adapters` names the popular ones whose names differ).
 */
const OTHER_NAMES: Record<string, [issuer: string, coinGecko: string]> = {
  amd: ['AMD', 'Advanced Micro Devices'],
  gld: ['Gold', 'SPDR Gold Shares'],
  mstr: ['MicroStrategy', 'Strategy'],
  qqq: ['Nasdaq', 'Invesco QQQ ETF'],
  spy: ['SP500', 'SPDR S&P 500 ETF Trust'],
  tqqq: ['TQQQ', 'ProShares UltraPro QQQ'],
}

/** Whether CoinGecko's `listed` name under this ticker is the company of this stock. */
export function isListingOf({ ticker, name }: StockName, listed: string): boolean {
  if (sameCompany(listed, name)) return true
  const other = OTHER_NAMES[ticker.toLowerCase()]
  return !!other && sameCompany(name, other[0]) && sameCompany(listed, other[1])
}

export type CoinGeckoStock = {
  symbol?: unknown;
  name?: unknown;
  asset_type?: unknown;
  tokenized_market_data?: {
    current_price?: unknown;
    price_change_percentage_24h?: unknown; // percent
    last_updated?: unknown;
  } | null;
}

type Listing = { name: string; price: number; change24h: number | null }
/** What was read for a ticker. No listing: CoinGecko has no stock with it. */
type Entry = { listings: Listing[]; at: number }

// One per process: the background refresh and the API routes are separate bundles (processState).
const state = processState('coingeckoStocks', () => ({
  entries: new LRUCache<string, Entry>({ max: 3_000, ttl: COINGECKO_MAX_AGE_MS, ttlResolution: 0, ttlAutopurge: true }),
  watched: new LRUCache<string, true>({ max: STOCK_WATCH_MAX, ttl: STOCK_WATCH_TTL_MS }),
  reading: new Map<string, Promise<void>>(),
  blockedUntil: 0,
  failures: 0,
  timer: undefined as ReturnType<typeof setTimeout> | undefined,
}))

const apiKey = () => process.env.COINGECKO_API_KEY?.trim() || undefined

function intervalMs(): number {
  const minutes = Number(process.env.COINGECKO_REFRESH_MINUTES)
  return minutes >= 1 ? minutes * 60_000 : COINGECKO_REFRESH_INTERVAL_MS
}

/** One call, at most PER_CALL tickers. The key goes in a header, never in the URL. */
export async function fetchCoinGeckoStocks(tickers: string[]): Promise<CoinGeckoStock[]> {
  const key = apiKey()
  const url = `${COINGECKO_STOCKS_URL}?vs_currency=usd&per_page=${PER_CALL}&symbols=${tickers.map(encodeURIComponent).join(',')}`
  const body = await fetchJson<CoinGeckoStock[]>(url, {
    ...(key ? { headers: { 'x-cg-demo-api-key': key } } : {}),
    signal: AbortSignal.timeout(STOCK_SOURCE_TIMEOUT_MS),
  })
  assertShape(Array.isArray(body), 'not a list of stocks', COINGECKO_STOCKS_URL)
  return body
}

/** A stock or ETF of the answer with a price of the last 24 h, or null. */
export function coinGeckoListing({ name, asset_type, tokenized_market_data: data }: CoinGeckoStock, now = Date.now()): Listing | null {
  const price = data?.current_price
  if (typeof name !== 'string' || (asset_type !== 'stock' && asset_type !== 'etf')) return null
  if (typeof price !== 'number' || !Number.isFinite(price) || !(price > 0)) return null
  if (!(now - Date.parse(String(data?.last_updated)) < COINGECKO_MAX_AGE_MS)) return null
  const percent = data?.price_change_percentage_24h
  const change24h = typeof percent === 'number' && Number.isFinite(percent) && percent > -100 ? percent / 100 : null
  return { name, price, change24h }
}

/** Reads these tickers, unless calls are on hold after a failure. Never throws. */
async function readNow(tickers: string[]): Promise<void> {
  if (!tickers.length || Date.now() < state.blockedUntil) return
  try {
    const answer = await fetchCoinGeckoStocks(tickers)
    const found = new Map<string, Listing[]>()
    for (const stock of answer) {
      const listing = coinGeckoListing(stock)
      if (!listing || typeof stock.symbol !== 'string') continue
      const ticker = stock.symbol.toLowerCase()
      found.set(ticker, [...(found.get(ticker) ?? []), listing])
    }
    for (const ticker of tickers) {
      // A full page may have left some out: nothing is said of the ones it doesn't have.
      if (answer.length < PER_CALL || found.has(ticker)) {
        state.entries.set(ticker, { listings: found.get(ticker) ?? [], at: Date.now() })
      }
    }
    state.failures = 0
  } catch (error) {
    const { message, source } = error as AdapterError
    // Slower after each failure, from the interval itself after a 429.
    const first = message.includes('HTTP 429') ? intervalMs() : SHORT_CACHE_TTL_MS
    state.blockedUntil = Date.now() + Math.min(first * 2 ** state.failures++, COINGECKO_MAX_BACKOFF_MS)
    const key = apiKey()
    // Without the URL: its tickers would push the HTTP status out of the line.
    const reason = source ? message.replace(` ${source}`, '') : message
    console.error('stock prices: CoinGecko failed:', (key ? reason.replaceAll(key, '***') : reason).slice(0, 120))
  }
}

/** `readNow`, remembered while it runs so that a ticker isn't asked twice at once. */
function read(tickers: string[]): Promise<void> {
  const reading = readNow(tickers).finally(() => tickers.forEach(ticker => state.reading.delete(ticker)))
  tickers.forEach(ticker => state.reading.set(ticker, reading))
  return reading
}

/** Waits only for the tickers never read (or not for 24 h). */
export async function loadCoinGecko(tickers: string[]): Promise<void> {
  const wanted = [...new Set(tickers.map(ticker => ticker.toLowerCase()))]
  const missing = wanted.filter(ticker => !state.entries.has(ticker))
  const running = missing.flatMap(ticker => state.reading.get(ticker) ?? [])
  const unread = missing.filter(ticker => !state.reading.has(ticker)).slice(0, PER_CALL)
  // Without a key nothing is scheduled: an old one is read again behind the answer.
  const old = apiKey() ? [] : wanted.filter(ticker => {
    const entry = state.entries.get(ticker)
    return entry && Date.now() - entry.at >= intervalMs() && !state.reading.has(ticker)
  })
  const call = unread.length || old.length ? read([...unread, ...old].slice(0, PER_CALL)) : undefined
  await Promise.all([...running, unread.length ? call : undefined])
}

/** The backup price per share of a stock. null: CoinGecko has none for it. undefined: its ticker isn't read. */
export function coinGeckoPrice({ ticker, name }: StockName): StockPrice | null | undefined {
  const entry = state.entries.get(ticker.toLowerCase())
  if (!entry) return undefined
  const listing = entry.listings.find(listed => isListingOf({ ticker, name }, listed.name))
  return listing ? { price: listing.price, priceSource: 'coingecko', change24h: listing.change24h } : null
}

/** Held or viewed just now: kept in the background refresh. */
export function watchStocks(stocks: StockName[]) {
  for (const { ticker } of stocks) state.watched.set(ticker.toLowerCase(), true)
}

/** One call for the popular stocks and the watched ones. */
export function refreshCoinGecko(): Promise<void> {
  return read([...new Set([...POPULAR_TICKERS, ...state.watched.keys()])].slice(0, PER_CALL))
}

/** Started by src/instrumentation.ts. Returns false when nothing was: no key, stocks off, or already running. */
export function startCoinGeckoRefresh(): boolean {
  if (!apiKey() || !isFeatureOn('stocks') || state.timer) return false
  const schedule = (delay: number) => {
    const timer = setTimeout(async () => {
      await refreshCoinGecko()
      if (state.timer === timer) schedule(Math.max(intervalMs(), state.blockedUntil - Date.now()))
    }, delay)
    timer.unref?.() // never keeps the process alive
    state.timer = timer
  }
  console.info(`Stocks: backup prices from CoinGecko, refreshed about every ${Math.round(intervalMs() / 60_000)} min`)
  schedule(0)
  return true
}

/** For tests. */
export function resetCoinGecko() {
  clearTimeout(state.timer)
  state.timer = undefined
  state.entries.clear()
  state.watched.clear()
  state.reading.clear()
  state.blockedUntil = 0
  state.failures = 0
}
