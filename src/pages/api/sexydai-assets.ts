import type { NextApiRequest, NextApiResponse } from 'next'
import { gnosis } from 'viem/chains'
import { getServerClient } from '@/adapters/context/server'
import sexyDaiAbi from '@/abis/sexyDaiAbi'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseAddress, parseArray, parseUint } from '@/lib/server/validate'

const MAX_ITEMS = 500

/**
 * POST { items: { address, shares }[] } → convertToAssets(shares) on each sDAI vault (Gnosis only).
 * Result: { assets: ({ status: 'success', assets: string } | { status: 'failure' })[] }, same order.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'sexydai-assets')) return
  try {
    const items = parseArray(req.body?.items, 'items', MAX_ITEMS).map(item => ({
      address: parseAddress((item as { address?: unknown })?.address, 'vault address'),
      shares: parseUint((item as { shares?: unknown })?.shares, 'shares'),
    }))
    if (items.length === 0) {
      return res.status(200).json({ assets: [] })
    }
    const results = await getServerClient(gnosis.id).multicall({
      allowFailure: true,
      contracts: items.map(({ address, shares }) => ({
        address,
        abi: sexyDaiAbi,
        functionName: 'convertToAssets' as const,
        args: [shares] as const,
      })),
    })
    return res.status(200).json({
      assets: results.map(result => result.status === 'success'
        ? { status: 'success', assets: String(result.result) }
        : { status: 'failure' }),
    })
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('sexydai-assets error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
