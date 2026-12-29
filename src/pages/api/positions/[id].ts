import type { NextApiRequest, NextApiResponse } from 'next'
import { createServerContext } from '@/adapters/context/server'
import { toAdapterError } from '@/adapters/errors'
import { adapters } from '@/adapters/registry'
import type { AccountPosition, SolanaAccountPosition } from '@/adapters/types'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseAddress, parseArray, parseSolanaAddress } from '@/lib/server/validate'

const MAX_ACCOUNTS = 20

export type PositionEntry = Omit<AccountPosition, 'balance'> & {
  balance: string; // base units, decimal string
}

export type SolanaPositionEntry = Omit<SolanaAccountPosition, 'balance'> & {
  balance: string; // base units, decimal string
}

/**
 * POST { accounts } → positions of these accounts, for the adapters that have `fetchPositions` (EVM accounts,
 * ADR 0009) or `fetchSolanaPositions` (Solana ones, ADR 0016). Fixed reads of the adapter: not a generic RPC. Not cached.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const adapter = adapters.find(a => a.id === req.query.id)
  if (!adapter?.fetchPositions && !adapter?.fetchSolanaPositions) {
    return res.status(404).json({ error: 'Unknown adapter' })
  }
  try {
    const list = parseArray(req.body?.accounts, 'accounts', MAX_ACCOUNTS)
    // Validated by the kind of wallet the adapter reads.
    const read = adapter.fetchSolanaPositions
      ? { solana: list.map(a => parseSolanaAddress(a, 'account')) }
      : { evm: list.map(a => parseAddress(a, 'account')) }
    // Weighted by the number of accounts (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'positions', Math.max(1, list.length))) return

    const found: (AccountPosition | SolanaAccountPosition)[] = read.solana
      ? await adapter.fetchSolanaPositions!(createServerContext(), read.solana)
      : await adapter.fetchPositions!(createServerContext(), read.evm)
    const positions = found.map(({ balance, ...position }) => ({ ...position, balance: balance.toString() }))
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
