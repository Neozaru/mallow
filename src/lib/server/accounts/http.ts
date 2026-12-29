/** What every account route does first (ADR 0021). */
import type { NextApiRequest, NextApiResponse } from 'next'
import { DatabaseUnavailable } from '../db'
import type { RateLimitedRoute } from '../limits'
import { rateLimited } from '../rateLimit'
import { openAccounts, type Accounts } from './accounts'
import { getAccountsConfig } from './config'

/**
 * Answers and returns null when the request can't go on: accounts off (404), wrong method, over the rate limit, a
 * change asked by another origin, or the database down (503). PR previews are the same site as mallow.money, so
 * `SameSite` doesn't stop them.
 */
export async function accountRoute(
  req: NextApiRequest,
  res: NextApiResponse,
  methods: string[],
  limit: RateLimitedRoute
): Promise<Accounts | null> {
  res.setHeader('Cache-Control', 'no-store')
  const config = getAccountsConfig()
  if (!config) {
    res.status(404).json({ error: 'Not found' })
    return null
  }
  if (!methods.includes(req.method ?? '')) {
    res.setHeader('Allow', methods.join(', '))
    res.status(405).json({ error: 'Method not allowed' })
    return null
  }
  if (await rateLimited(req, res, limit)) return null
  if (req.method !== 'GET' && req.headers.origin !== config.origin) {
    res.status(403).json({ error: 'Forbidden' })
    return null
  }
  try {
    return await openAccounts(config)
  } catch (error) {
    fail(res, 'open', error)
    return null
  }
}

/** Only the cookie goes to Better Auth: no IP address, no browser name. */
export const authHeaders = (req: NextApiRequest) => new Headers({ cookie: req.headers.cookie ?? '' })

export function forwardCookies(res: NextApiResponse, headers: Headers) {
  const cookies = headers.getSetCookie()
  if (cookies.length > 0) res.setHeader('Set-Cookie', cookies)
}

/** The signed-in user, or null. Renews the session cookie when it is due. */
export async function getUser({ auth }: Accounts, req: NextApiRequest, res: NextApiResponse) {
  const { headers, response } = await auth.api.getSession({ headers: authHeaders(req), returnHeaders: true })
  forwardCookies(res, headers)
  return response?.user ?? null
}

/** The body, only if it is an object with exactly these fields. */
export function exactBody(req: NextApiRequest, keys: string[]): Record<string, unknown> | null {
  const body = req.body
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  return Object.keys(body).length === keys.length && keys.every(key => key in body) ? body : null
}

/** Logs the kind of error only: a message could quote an email or a wallet address. */
export function fail(res: NextApiResponse, where: string, error: unknown) {
  // The database layer has already said why, once, without the password.
  if (error instanceof DatabaseUnavailable) return void res.status(503).json({ error: 'unavailable' })
  console.error(`accounts: ${where} failed`, (error as Error).name, (error as NodeJS.ErrnoException).code ?? '')
  res.status(500).json({ error: 'Internal error' })
}
