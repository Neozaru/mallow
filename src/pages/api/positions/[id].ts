import type { NextApiRequest, NextApiResponse } from 'next'
import { createServerContext } from '@/adapters/context/server'
import { toAdapterError } from '@/adapters/errors'
import { adapters } from '@/adapters/registry'
import type { AccountPosition } from '@/adapters/types'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseAddress, parseArray } from '@/lib/server/validate'

const MAX_ACCOUNTS = 20

export type PositionEntry = Omit<AccountPosition, 'balance'> & {
  balance: string; // base units, decimal string
}

/**
 * POST { accounts: Address[] } → positions of these accounts, for the adapters that have
 * `fetchPositions` (ADR 0009). Fixed reads of the adapter: not a generic RPC. Not cached.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const adapter = adapters.find(a => a.id === req.query.id)
  if (!adapter?.fetchPositions) {
    return res.status(404).json({ error: 'Unknown adapter' })
  }
  try {
    const accounts = parseArray(req.body?.accounts, 'accounts', MAX_ACCOUNTS).map(a => parseAddress(a, 'account'))
    // Weighted by the number of accounts (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'positions', Math.max(1, accounts.length))) return

    const positions: PositionEntry[] = (await adapter.fetchPositions(createServerContext(), accounts))
      .map(({ balance, ...position }) => ({ ...position, balance: balance.toString() }))
    return res.status(200).json({ positions, fetchedAt: Date.now() })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    // The kind only: RPC error messages can hold the RPC URL (API key) and the accounts.
    console.error(`positions ${adapter.id} failed`, toAdapterError(error).kind)
    return res.status(502).json({ error: 'Positions read failed' })
  }
}
