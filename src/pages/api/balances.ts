import type { NextApiRequest, NextApiResponse } from 'next'
import type { Address } from 'viem'
import { balanceKey, getChainBalances } from '@/lib/server/balancesCache'
import { isForceRequest, rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseAddress, parseArray, parseChainId } from '@/lib/server/validate'

const MAX_ACCOUNTS = 20
const MAX_TOKENS = 2000
const MAX_CALLS = 10_000

export type BalanceEntry = {
  accountAddress: Address;
  tokenAddress: Address;
  chainId: number;
  status: 'success' | 'failure';
  balance: string; // base units, decimal string
}

/**
 * POST { accounts: Address[], tokens: { address, chainId }[] } → balanceOf(account) for every
 * (account, token) pair, account-major, via multicall. Fixed call (erc20 balanceOf): not a generic RPC.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const accounts = parseArray(req.body?.accounts, 'accounts', MAX_ACCOUNTS).map(a => parseAddress(a, 'account'))
    const tokens = parseArray(req.body?.tokens, 'tokens', MAX_TOKENS).map(t => ({
      address: parseAddress((t as { address?: unknown })?.address, 'token address'),
      chainId: parseChainId((t as { chainId?: unknown })?.chainId),
    }))
    if (accounts.length * tokens.length > MAX_CALLS) {
      throw new BadRequestError('Too many calls')
    }
    // Weighted by the number of balanceOf calls (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'balances', accounts.length * tokens.length)) return

    const entries: BalanceEntry[] = accounts.flatMap(accountAddress => tokens.map(token => ({
      accountAddress,
      tokenAddress: token.address,
      chainId: token.chainId,
      status: 'failure' as const,
      balance: '0',
    })))

    const indexesByChain = new Map<number, number[]>()
    entries.forEach((entry, i) => indexesByChain.set(entry.chainId, [...(indexesByChain.get(entry.chainId) ?? []), i]))

    const force = isForceRequest(req)
    let fetchedAt = Date.now() // oldest chain read
    await Promise.all([...indexesByChain.entries()].map(async ([chainId, indexes]) => {
      try {
        // Cached per (chainId, accounts, tokens of that chain), 60 s; `?force=1` refetches.
        const { balances, fetchedAt: chainFetchedAt } = await getChainBalances(
          chainId,
          accounts,
          indexes.map(i => entries[i].tokenAddress),
          { force }
        )
        fetchedAt = Math.min(fetchedAt, chainFetchedAt)
        indexes.forEach(i => {
          const found = balances.get(balanceKey(entries[i].accountAddress, entries[i].tokenAddress))
          if (found) {
            entries[i].status = found.status
            entries[i].balance = found.balance
          }
        })
      } catch (error) {
        // Whole chain failed: its entries stay 'failure' (the UI shows a 0 balance, as before).
        console.error(`balances: chain ${chainId} failed`, (error as Error).name)
      }
    }))

    return res.status(200).json({ balances: entries, fetchedAt })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('balances error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
