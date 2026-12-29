import type { NextApiRequest, NextApiResponse } from 'next'
import { APIError } from 'better-auth/api'
import { accountRoute, exactBody, fail, forwardCookies } from '@/lib/server/accounts/http'
import { parseEmail } from '@/lib/server/validate'

/** POST { email, code } → the session cookie. The first sign-in of an address creates its account. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accounts = await accountRoute(req, res, ['POST'], 'account-sign-in')
  if (!accounts) return
  const body = exactBody(req, ['email', 'code'])
  const email = parseEmail(body?.email)
  const code = body?.code
  if (!email || typeof code !== 'string' || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'wrong-code' })

  try {
    const { headers, response } = await accounts.auth.api.signInEmailOTP({ body: { email, otp: code }, returnHeaders: true })
    forwardCookies(res, headers)
    return res.status(200).json({ user: { id: response.user.id, email: response.user.email } })
  } catch (error) {
    // Wrong, expired or tried too many times: the same way out, ask for a new code.
    if (error instanceof APIError) return res.status(400).json({ error: 'wrong-code' })
    return fail(res, 'sign-in', error)
  }
}
