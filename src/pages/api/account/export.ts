import type { NextApiRequest, NextApiResponse } from 'next'
import { accountRoute, fail, getUser } from '@/lib/server/accounts/http'

/** GET → a JSON file with everything the account holds. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accounts = await accountRoute(req, res, ['GET'], 'account')
  if (!accounts) return
  try {
    const user = await getUser(accounts, req, res)
    if (!user) return res.status(401).json({ error: 'signed-out' })
    const { settings, updatedAt } = await accounts.readSettings(user.id)
    const signIns = await accounts.listSessions(user.id)
    res.setHeader('Content-Disposition', 'attachment; filename="mallow-account.json"')
    return res.status(200).json({
      email: user.email,
      createdAt: user.createdAt,
      signIns,
      settingsSavedAt: updatedAt,
      settings,
    })
  } catch (error) {
    return fail(res, 'export', error)
  }
}
