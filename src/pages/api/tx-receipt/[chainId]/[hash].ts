import type { NextApiRequest, NextApiResponse } from 'next'
import { getServerClient } from '@/adapters/context/server'
import { rateLimited } from '@/lib/server/rateLimit'
import { BadRequestError, parseBytes32, parseChainId } from '@/lib/server/validate'

/**
 * GET → receipt of a transaction sent by the user's wallet. 200 { receipt: null } while it is not
 * mined, else { receipt: { status, transactionHash, blockNumber } }.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'tx-receipt')) return
  try {
    const chainId = parseChainId(req.query.chainId)
    const hash = parseBytes32(req.query.hash, 'transaction hash')
    try {
      const receipt = await getServerClient(chainId).getTransactionReceipt({ hash })
      return res.status(200).json({
        receipt: {
          status: receipt.status,
          transactionHash: receipt.transactionHash,
          blockNumber: receipt.blockNumber.toString(),
        },
      })
    } catch (error) {
      if ((error as Error).name === 'TransactionReceiptNotFoundError') {
        return res.status(200).json({ receipt: null })
      }
      throw error
    }
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('tx-receipt error', (error as Error).name)
    return res.status(502).json({ error: 'Receipt read failed' })
  }
}
