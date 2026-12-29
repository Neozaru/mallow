import type { NextApiRequest, NextApiResponse } from 'next'
import { isForceRequest, rateLimited } from '@/lib/server/rateLimit'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import { BadRequestError, parseArray, parseSolanaAddress } from '@/lib/server/validate'

const MAX_ACCOUNTS = 20
const MAX_TOKENS = 100

export type SolanaBalanceEntry = {
  accountAddress: SolanaAddress;
  tokenAddress: SolanaAddress; // mint
  status: 'success' | 'failure';
  balance: string; // base units, decimal string
  decimals: number; // 0 when the wallet holds none
  uiAmount: number;
}

/**
 * POST { accounts: SolanaAddress[], tokens: SolanaAddress[] (mints) } → the balance of each mint for each account.
 * Fixed call (getTokenAccountsByOwner, ADR 0016): not a generic RPC.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const accounts = parseArray(req.body?.accounts, 'accounts', MAX_ACCOUNTS).map(a => parseSolanaAddress(a, 'account'))
    const tokens = parseArray(req.body?.tokens, 'tokens', MAX_TOKENS).map(t => parseSolanaAddress(t, 'token address'))
    // Weighted by the number of accounts (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'solana-balances', Math.max(1, accounts.length))) return

    const force = isForceRequest(req)
    let fetchedAt = Date.now() // oldest chain read
    const balances: SolanaBalanceEntry[] = (await Promise.all(accounts.map(async accountAddress => {
      let status: SolanaBalanceEntry['status'] = 'success'
      let found: Awaited<ReturnType<typeof getSolanaWalletBalances>>['balances'] = new Map()
      try {
        const wallet = await getSolanaWalletBalances(accountAddress, tokens, { force })
        found = wallet.balances
        fetchedAt = Math.min(fetchedAt, wallet.fetchedAt)
      } catch (error) {
        // Its entries are 'failure': the UI shows a partial total.
        status = 'failure'
        console.error('solana balances failed:', (error as Error).message)
      }
      return tokens.map(tokenAddress => {
        const entry = found.get(tokenAddress)
        return {
          accountAddress,
          tokenAddress,
          status,
          balance: entry?.balance.toString() ?? '0',
          decimals: entry?.decimals ?? 0,
          uiAmount: entry?.uiAmount ?? 0,
        }
      })
    }))).flat()

    return res.status(200).json({ balances, fetchedAt })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('solana balances error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
