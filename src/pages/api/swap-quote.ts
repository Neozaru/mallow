import type { NextApiRequest, NextApiResponse } from 'next'
import { getServerClient } from '@/adapters/context/server'
import mallowManagerAbi from '@/abis/mallowManager.abi'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, getManagerAddress, parseAddress, parseBytes32, parseChainId, parseUint } from '@/lib/server/validate'

/**
 * POST { chainId, baseAssetAddress, fromProtocol, toProtocol, fromPoolAddress, toPoolAddress,
 * fromLpTokenAddress, amountIn, toLpTokenAddress } → mallowManager.previewExecuteOperation (view).
 * Result: { quote: string[] } (the returned uint tuple, decimal strings). The contract is the one
 * configured for the chain.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'swap-quote')) return
  try {
    const body = req.body ?? {}
    const chainId = parseChainId(body.chainId)
    const manager = getManagerAddress(chainId)
    const args = [
      parseAddress(body.baseAssetAddress, 'baseAssetAddress'),
      parseBytes32(body.fromProtocol, 'fromProtocol'),
      parseBytes32(body.toProtocol, 'toProtocol'),
      parseAddress(body.fromPoolAddress, 'fromPoolAddress'),
      parseAddress(body.toPoolAddress, 'toPoolAddress'),
      parseAddress(body.fromLpTokenAddress, 'fromLpTokenAddress'),
      parseUint(body.amountIn, 'amountIn'),
      parseAddress(body.toLpTokenAddress, 'toLpTokenAddress'),
    ] as const
    const quote = await getServerClient(chainId).readContract({
      abi: mallowManagerAbi,
      address: manager,
      functionName: 'previewExecuteOperation',
      args,
    })
    return res.status(200).json({ quote: (quote as readonly bigint[]).map(String) })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    // Typically a revert: "no route available" for the UI.
    console.error('swap-quote error', (error as Error).name)
    return res.status(502).json({ error: 'No quote available' })
  }
}
