import type { NextApiRequest, NextApiResponse } from 'next'
import { RateLimiterMemory, type RateLimiterRes } from 'rate-limiter-flexible'
import {
  CODES_PER_EMAIL, CODES_PER_EMAIL_WINDOW_SECONDS, FORCE_RATE_LIMITS, MAILS_PER_DAY, RATE_LIMITS, RATE_LIMIT_WINDOW_SECONDS,
  type RateLimitedRoute,
} from './limits'

/**
 * IPv6 clients usually own a whole /64: group them by it, or one client could use 2^64 keys.
 * IPv4 (and IPv4-mapped IPv6) addresses are kept whole.
 */
export function normalizeIp(ip: string): string {
  const address = ip.split('%')[0].toLowerCase()
  if (!address.includes(':')) return address
  const mapped = address.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return mapped[1]
  let head: string[]
  let tail: string[] = []
  if (address.includes('::')) {
    const [left, right] = address.split('::')
    head = left ? left.split(':') : []
    tail = right ? right.split(':') : []
  } else {
    head = address.split(':')
  }
  const groups = [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
  return `${groups.slice(0, 4).map(g => g.padStart(4, '0')).join(':')}::/64`
}

/**
 * Client IP, for rate limiting. Default: the socket address, which clients can't spoof.
 * Only when env `TRUST_PROXY` is set (a reverse proxy appends the real client to `x-forwarded-for`)
 * is the header read, and then its LAST entry (earlier ones are client-controlled).
 */
export function getClientIp(req: Pick<NextApiRequest, 'headers' | 'socket'>): string {
  let ip: string | undefined
  if (process.env.TRUST_PROXY) {
    const forwarded = req.headers['x-forwarded-for']
    const header = Array.isArray(forwarded) ? forwarded.join(',') : forwarded
    ip = header?.split(',').at(-1)?.trim()
  }
  ip = ip || req.socket?.remoteAddress
  return ip ? normalizeIp(ip) : 'unknown'
}

/** `?force=1`: bypass the server cache. */
export function isForceRequest(req: Pick<NextApiRequest, 'query'>): boolean {
  return req.query?.force === '1'
}

const limiters = new Map<string, RateLimiterMemory>()

function limiterFor(name: string, points: number, duration: number): RateLimiterMemory {
  let limiter = limiters.get(name)
  if (!limiter) {
    limiter = new RateLimiterMemory({ keyPrefix: name, points, duration })
    limiters.set(name, limiter)
  }
  return limiter
}

/** For tests. */
export function resetRateLimits() {
  limiters.clear()
}

/** Consumes `weight` points; returns the seconds to wait when over budget, else 0. */
async function consume(name: string, limit: number, key: string, weight: number, duration = RATE_LIMIT_WINDOW_SECONDS): Promise<number> {
  if (limit <= 0) return 0
  try {
    // A request heavier than the whole budget would never pass: cap it at one full window.
    await limiterFor(name, limit, duration).consume(key, Math.min(weight, limit))
    return 0
  } catch (rejection) {
    return Math.max(1, Math.ceil((rejection as RateLimiterRes).msBeforeNext / 1000))
  }
}

/**
 * Rate limit of a request, per client IP and route. Resolves to the seconds to wait, 0 = allowed.
 * `force=1` requests also consume the stricter FORCE_RATE_LIMITS budget.
 */
export async function checkRequest(req: NextApiRequest, route: RateLimitedRoute, weight = 1): Promise<number> {
  const ip = getClientIp(req)
  if (isForceRequest(req) && route in FORCE_RATE_LIMITS) {
    const limit = FORCE_RATE_LIMITS[route as keyof typeof FORCE_RATE_LIMITS]
    const wait = await consume(`${route}:force`, limit, ip, weight)
    if (wait > 0) return wait
  }
  return consume(route, RATE_LIMITS[route], ip, weight)
}

/**
 * Limit of the sign-in mails, whoever asks (ADR 0021): per address, then per day. Resolves to the seconds to wait,
 * 0 = send it. The address is asked first, so that hammering one doesn't use up the day.
 */
export async function checkMail(email: string): Promise<number> {
  return await consume('mail:address', CODES_PER_EMAIL, email, 1, CODES_PER_EMAIL_WINDOW_SECONDS)
    || consume('mail:day', MAILS_PER_DAY, 'all', 1, 86_400)
}

/** API route guard (every read route must call it): answers 429 + Retry-After and returns true when over budget. */
export async function rateLimited(
  req: NextApiRequest,
  res: NextApiResponse,
  route: RateLimitedRoute,
  weight = 1
): Promise<boolean> {
  const retryAfter = await checkRequest(req, route, weight)
  if (retryAfter === 0) return false
  res.setHeader('Retry-After', String(retryAfter))
  res.status(429).json({ error: 'Too many requests' })
  return true
}
