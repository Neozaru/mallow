import type { NextApiRequest, NextApiResponse } from 'next'
import { erc20Abi, type Address } from 'viem'
import { getServerClient } from '@/adapters/context/server'
import { rateLimited } from '@/lib/server/rateLimit'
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
    if (rateLimited(req, res, 'balances', accounts.length * tokens.length)) return

    const entries: BalanceEntry[] = accounts.flatMap(accountAddress => tokens.map(token => ({
      accountAddress,
      tokenAddress: token.address,
      chainId: token.chainId,
      status: 'failure' as const,
      balance: '0',
    })))

    const indexesByChain = new Map<number, number[]>()
    entries.forEach((entry, i) => indexesByChain.set(entry.chainId, [...(indexesByChain.get(entry.chainId) ?? []), i]))

    await Promise.all([...indexesByChain.entries()].map(async ([chainId, indexes]) => {
      try {
        const results = await getServerClient(chainId).multicall({
          allowFailure: true,
          batchSize: 512, // 1024 default value fails with Alchemy when tracking too many addresses
          contracts: indexes.map(i => ({
            address: entries[i].tokenAddress,
            abi: erc20Abi,
            functionName: 'balanceOf' as const,
            args: [entries[i].accountAddress] as const,
          })),
        })
        results.forEach((result, j) => {
          if (result.status === 'success') {
            entries[indexes[j]].status = 'success'
            entries[indexes[j]].balance = result.result.toString()
          }
        })
      } catch (error) {
        // Whole chain failed: its entries stay 'failure' (the UI shows a 0 balance, as before).
        console.error(`balances: chain ${chainId} failed`, (error as Error).name)
      }
    }))

    return res.status(200).json({ balances: entries })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('balances error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
