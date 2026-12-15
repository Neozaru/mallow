import type { NextApiRequest, NextApiResponse } from 'next'
import { RATE_LIMITS, RATE_LIMIT_MAX_ENTRIES, RATE_LIMIT_WINDOW_MS, type RateLimitedRoute } from './limits'

type Window = { start: number; used: number }

/** Insertion-ordered: oldest windows first, which is what eviction relies on. */
const windows = new Map<string, Window>()

/**
 * Client IP: first `x-forwarded-for` entry when present, else the socket address. The production
 * reverse proxy must set (overwrite) `x-forwarded-for`, otherwise clients can spoof it.
 */
export function getClientIp(req: Pick<NextApiRequest, 'headers' | 'socket'>): string {
  const forwarded = req.headers['x-forwarded-for']
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim()
  return first || req.socket?.remoteAddress || 'unknown'
}

/**
 * Fixed-window counter. Returns 0 when the request is allowed, else the seconds to wait.
 * `weight` is the cost of the request (default 1).
 */
export function checkRateLimit(key: string, limit: number, weight = 1, now = Date.now()): number {
  if (limit <= 0) return 0
  let w = windows.get(key)
  if (!w || now - w.start >= RATE_LIMIT_WINDOW_MS) {
    windows.delete(key)
    if (windows.size >= RATE_LIMIT_MAX_ENTRIES) evict(now)
    w = { start: now, used: 0 }
    windows.set(key, w)
  }
  if (w.used + weight > limit) {
    return Math.max(1, Math.ceil((w.start + RATE_LIMIT_WINDOW_MS - now) / 1000))
  }
  w.used += weight
  return 0
}

function evict(now: number) {
  for (const [key, w] of windows) {
    if (now - w.start >= RATE_LIMIT_WINDOW_MS) windows.delete(key)
  }
  // Still full of live windows: drop the oldest ones.
  for (const key of windows.keys()) {
    if (windows.size < RATE_LIMIT_MAX_ENTRIES) break
    windows.delete(key)
  }
}

/** For tests. */
export function resetRateLimits() {
  windows.clear()
}
export function rateLimitSize() {
  return windows.size
}

/** API route guard: answers 429 + Retry-After and returns true when over budget. */
export function rateLimited(
  req: NextApiRequest,
  res: NextApiResponse,
  route: RateLimitedRoute,
  weight = 1
): boolean {
  const limit = RATE_LIMITS[route]
  // A request heavier than the whole budget would never pass: cap it at one full window.
  const retryAfter = checkRateLimit(`${route}|${getClientIp(req)}`, limit, Math.min(weight, limit || weight))
  if (retryAfter === 0) return false
  res.setHeader('Retry-After', String(retryAfter))
  res.status(429).json({ error: 'Too many requests' })
  return true
}
