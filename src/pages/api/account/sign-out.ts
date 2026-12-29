import type { NextApiRequest, NextApiResponse } from 'next'
import { accountRoute, authHeaders, fail, forwardCookies } from '@/lib/server/accounts/http'

/** POST → ends this browser's session. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accounts = await accountRoute(req, res, ['POST'], 'account')
  if (!accounts) return
  try {
    const { headers } = await accounts.auth.api.signOut({ headers: authHeaders(req), returnHeaders: true })
    forwardCookies(res, headers)
    return res.status(200).json({})
  } catch (error) {
    return fail(res, 'sign-out', error)
  }
}
