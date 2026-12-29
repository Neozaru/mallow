/**
 * Server-side cache and rate-limit tuning, in one place. In memory (one Next process): no Redis. Caches use
 * `lru-cache`, rate limits `rate-limiter-flexible` (ADR 0003). The only thing kept in the database is the opportunities
 * (ADR 0022). Set a limit to 0 to disable the matching feature.
 */

/**
 * With a database (`DATABASE_URL`, ADR 0022): every adapter is refreshed at start, then about this often (±10 %).
 * Without one, the TTLs below apply.
 */
export const OPPORTUNITIES_REFRESH_INTERVAL_MS = 3_600_000
/** After a failed or partial refresh. */
export const OPPORTUNITIES_RETRY_MS = 5 * 60_000
/** A read of a source that takes longer is a failure: a source that never answers must not hold back the others. */
export const OPPORTUNITIES_REFRESH_TIMEOUT_MS = 2 * 60_000
/** A saved result older than this is shown as old, even if no refresh failed. */
export const OPPORTUNITIES_STALE_AFTER_MS = 2 * OPPORTUNITIES_REFRESH_INTERVAL_MS
/** A saved result, or what is kept of a failing chain, is no longer shown after this time. */
export const OPPORTUNITIES_MAX_AGE_MS = 24 * 3_600_000
/** Adapters refreshed at the same time. */
export const OPPORTUNITIES_REFRESH_CONCURRENCY = 3
/** At start, adapters are started this far apart. */
export const OPPORTUNITIES_REFRESH_STAGGER_MS = 1_000

/** A database that is slower than this counts as down. */
export const DATABASE_CONNECT_TIMEOUT_MS = 2_000
export const DATABASE_QUERY_TIMEOUT_MS = 3_000
/** After a failure, the database is not tried again for this long. */
export const DATABASE_RETRY_MS = 30_000
export const DATABASE_MAX_CONNECTIONS = 4

/** Adapter result cache: default TTL (an adapter's own `staleTimeMs` wins only if shorter). 0 = no cache. */
export const ADAPTER_CACHE_TTL_MS = 600_000
/** Max cached adapter results (there is one entry per adapter, this is only a safety bound). */
export const ADAPTER_CACHE_MAX_ENTRIES = 100
/** TTL of a result with `partialFailures`, or computed while a dependency failed (fallback used). */
export const SHORT_CACHE_TTL_MS = 10_000

/** Balances cache TTL, keyed by (chainId, sorted accounts, sorted tokens), on Solana by (account, mints). 0 = no cache. */
export const BALANCES_CACHE_TTL_MS = 60_000
/** Max cached balance entries (one per chain per distinct accounts/tokens set). */
export const BALANCES_CACHE_MAX_ENTRIES = 500

/** Tokenized stock list (ADR 0017): a new listing shows within this time. A failed refresh keeps the last list. */
export const STOCK_LIST_CACHE_TTL_MS = 6 * 3_600_000
/** Stock price per token. After a failed source call: SHORT_CACHE_TTL_MS. */
export const STOCK_PRICE_CACHE_TTL_MS = 60_000
/** Max cached stock prices (about 1,500 xStocks and 569 Coinbase stocks on 2026-12-29). */
export const STOCK_PRICE_CACHE_MAX_ENTRIES = 3_000
/**
 * Multicall bytes per eth_call to read a wallet's Base stocks (ADR 0019): 569 tokens in 3 calls, not 41. Not tested with
 * Alchemy: what fails at this size is read again in default ones (balancesCache).
 */
export const STOCK_BALANCES_BATCH_BYTES = 8_192
/** A stock list page or a price source: give up after this time. */
export const STOCK_SOURCE_TIMEOUT_MS = 10_000

/** Accounts (ADR 0021). A session is renewed by use. */
export const SESSION_TTL_SECONDS = 30 * 86_400
export const CODE_TTL_SECONDS = 300
export const CODE_ATTEMPTS = 3
/** Codes sent to one address per window: 3 per 15 minutes. */
export const CODES_PER_EMAIL = 3
export const CODES_PER_EMAIL_WINDOW_SECONDS = 900
/** Mails per day, all addresses: bounds the bill and the abuse. */
export const MAILS_PER_DAY = 200
export const MAIL_TIMEOUT_MS = 10_000

/** Rate limit: window length. */
export const RATE_LIMIT_WINDOW_SECONDS = 60

/**
 * Budget per IP per window, per route. Unit = requests, except `balances` where unit = balanceOf
 * calls (accounts x tokens), `positions`, `solana-balances` and `stocks` where unit = accounts, `stock-prices` where
 * unit = tokens. 0 = no limit for that route.
 */
export const RATE_LIMITS = {
  adapters: 120, // the Dashboard loads every adapter once, plus react-query refetches
  balances: 100_000, // e.g. 10 full requests of 20 accounts x 500 tokens per minute
  positions: 300, // accounts, not cached: e.g. 15 full requests of 20 accounts per minute
  'solana-balances': 120, // accounts: 2 RPC calls each
  stocks: 120, // accounts: 2 RPC calls each (Solana) or 3 (Base), and prices
  'stock-list': 60, // the whole list, from the 6 h cache
  'stock-prices': 150, // tokens: 15 pages of Explore (ADR 0018)
  'sexydai-assets': 60,
  allowance: 60,
  'swap-quote': 60,
  'tx-receipt': 90, // polled every 2 s after a swap (30/min)
  exchanges: 60, // exchange proxies: a few calls per exchange per dashboard load
  account: 120, // status, saved settings, export, sign out, delete
  'account-code': 5, // emails asked; also CODES_PER_EMAIL and MAILS_PER_DAY
  'account-sign-in': 10, // a code is also tried CODE_ATTEMPTS times at most
} as const

/**
 * Stricter budget for `force=1` requests (cache bypass), per IP per window, per route: roughly one
 * full forced Dashboard refresh per minute. Forced requests also count in RATE_LIMITS.
 * Routes absent here have no `force` parameter.
 */
export const FORCE_RATE_LIMITS = {
  adapters: 10, // one forced refresh = one call per adapter
  balances: 5_000, // balanceOf calls (accounts x tokens)
  'solana-balances': 20, // accounts
  stocks: 20, // accounts
} as const

export type RateLimitedRoute = keyof typeof RATE_LIMITS
