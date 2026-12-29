import type { NextApiRequest, NextApiResponse } from 'next'
import { isSyncedSettings } from '@/lib/accountSettings'
import { accountRoute, exactBody, fail, getUser } from '@/lib/server/accounts/http'

export const config = { api: { bodyParser: { sizeLimit: '100kb' } } }

/**
 * GET → { userId, version, settings }. PUT { version, settings } → { version }: `version` is the one the change was
 * made from; when another device saved since, 409 and nothing is written. Wallets and manual positions only.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accounts = await accountRoute(req, res, ['GET', 'PUT'], 'account')
  if (!accounts) return
  try {
    const user = await getUser(accounts, req, res)
    if (!user) return res.status(401).json({ error: 'signed-out' })

    if (req.method === 'GET') {
      const { version, settings } = await accounts.readSettings(user.id)
      return res.status(200).json({ userId: user.id, version, settings })
    }

    const body = exactBody(req, ['version', 'settings'])
    const baseVersion = body?.version
    // The column is a 32-bit integer.
    if (!Number.isInteger(baseVersion) || (baseVersion as number) < 0 || (baseVersion as number) >= 2 ** 31 - 1 || !isSyncedSettings(body!.settings)) {
      return res.status(400).json({ error: 'invalid-settings' })
    }
    const version = await accounts.writeSettings(user.id, baseVersion as number, body!.settings)
    if (version === null) return res.status(409).json({ error: 'conflict' })
    return res.status(200).json({ version })
  } catch (error) {
    return fail(res, 'settings', error)
  }
}
