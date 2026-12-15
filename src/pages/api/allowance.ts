import type { NextApiRequest, NextApiResponse } from 'next'
import { erc20Abi } from 'viem'
import { getServerClient } from '@/adapters/context/server'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, getManagerAddress, parseAddress, parseChainId } from '@/lib/server/validate'

/**
 * GET ?chainId&token&owner&spender → erc20 allowance(owner, spender). The spender must be the
 * mallowManager configured for the chain.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'allowance')) return
  try {
    const chainId = parseChainId(req.query.chainId)
    const token = parseAddress(req.query.token, 'token')
    const owner = parseAddress(req.query.owner, 'owner')
    const spender = parseAddress(req.query.spender, 'spender')
    if (spender.toLowerCase() !== getManagerAddress(chainId).toLowerCase()) {
      throw new BadRequestError('Spender is not the mallow manager of this chain')
    }
    const allowance = await getServerClient(chainId).readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, spender],
    })
    return res.status(200).json({ allowance: allowance.toString() })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('allowance error', (error as Error).name)
    return res.status(502).json({ error: 'Allowance read failed' })
  }
}
