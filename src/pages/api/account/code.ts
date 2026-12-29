import type { NextApiRequest, NextApiResponse } from 'next'
import { accountRoute, exactBody, fail } from '@/lib/server/accounts/http'
import { sendCode } from '@/lib/server/accounts/mail'
import { checkMail } from '@/lib/server/rateLimit'
import { parseEmail } from '@/lib/server/validate'

/** POST { email } → emails a 6-digit code. Same answer whether the address has an account or not. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accounts = await accountRoute(req, res, ['POST'], 'account-code')
  if (!accounts) return
  const email = parseEmail(exactBody(req, ['email'])?.email)
  if (!email) return res.status(400).json({ error: 'invalid-email' })

  const retryAfter = await checkMail(email)
  if (retryAfter > 0) {
    res.setHeader('Retry-After', String(retryAfter))
    return res.status(429).json({ error: 'Too many requests' })
  }
  try {
    const code = await accounts.auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } })
    await sendCode(accounts.config.mail, email, code)
    return res.status(200).json({})
  } catch (error) {
    return fail(res, 'code', error)
  }
}
