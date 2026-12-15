/**
 * Server-side cache and rate-limit tuning, in one place. In memory only (one Next process): no
 * Redis, no database. Set a value to 0 to disable the matching feature.
 */

/** Adapter result cache: default TTL (an adapter's own `staleTimeMs` wins). 0 = no cache. */
export const ADAPTER_CACHE_TTL_MS = 60_000
/** Max cached adapter results (there is one entry per adapter, this is only a safety bound). */
export const ADAPTER_CACHE_MAX_ENTRIES = 100

/** Rate limit: fixed window length. */
export const RATE_LIMIT_WINDOW_MS = 60_000
/** Max (ip, route) windows kept in memory; expired windows are evicted first, then the oldest. */
export const RATE_LIMIT_MAX_ENTRIES = 10_000

/**
 * Budget per IP per window, per route. Unit = requests, except `balances` where unit = balanceOf
 * calls (accounts x tokens). 0 = no limit for that route.
 */
export const RATE_LIMITS = {
  adapters: 120, // Pro page loads every adapter once, plus react-query refetches
  balances: 100_000, // e.g. 10 full requests of 20 accounts x 500 tokens per minute
  'sexydai-assets': 60,
  allowance: 60,
  'swap-quote': 60,
  'tx-receipt': 90, // polled every 2 s after a swap (30/min)
} as const

export type RateLimitedRoute = keyof typeof RATE_LIMITS
