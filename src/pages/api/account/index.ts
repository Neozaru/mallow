import type { NextApiRequest, NextApiResponse } from 'next'
import { APIError } from 'better-auth/api'
import { openAccounts } from '@/lib/server/accounts/accounts'
import { getAccountsConfig } from '@/lib/server/accounts/config'
import { DatabaseUnavailable } from '@/lib/server/db'
import { accountRoute, authHeaders, fail, forwardCookies, getUser } from '@/lib/server/accounts/http'
import { rateLimited } from '@/lib/server/rateLimit'

/**
 * GET → are there accounts here, and who is signed in. It is what the page asks before it shows anything, so it
 * answers `{ enabled: false }`, not 404, when accounts are off, and `{ enabled: true, unavailable: true }` while the
 * database is down: the page then says why nobody can sign in.
 * DELETE → removes the account and everything saved with it. The browser keeps its own data.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store')
    if (await rateLimited(req, res, 'account')) return
    const config = getAccountsConfig()
    if (!config) return res.status(200).json({ enabled: false })
    try {
      const user = await getUser(await openAccounts(config), req, res)
      return res.status(200).json({ enabled: true, user: user && { id: user.id, email: user.email } })
    } catch (error) {
      if (error instanceof DatabaseUnavailable) return res.status(200).json({ enabled: true, unavailable: true })
      return fail(res, 'status', error)
    }
  }

  const accounts = await accountRoute(req, res, ['GET', 'DELETE'], 'account')
  if (!accounts) return
  try {
    if (!await getUser(accounts, req, res)) return res.status(401).json({ error: 'signed-out' })
    const { headers } = await accounts.auth.api.deleteUser({ headers: authHeaders(req), body: {}, returnHeaders: true })
    forwardCookies(res, headers)
    return res.status(200).json({})
  } catch (error) {
    // A sign-in older than a day: a new code first.
    if (error instanceof APIError && error.body?.code === 'SESSION_EXPIRED') return res.status(403).json({ error: 'sign-in-again' })
    return fail(res, 'delete', error)
  }
}
