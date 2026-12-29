import type { NextApiRequest, NextApiResponse } from 'next'
import { adapters } from '@/adapters/registry'
import { runAdapterOnServer } from '@/adapters/serverRun'
import { serializeAdapterError, serializeAdapterResult } from '@/adapters/serialize'
import { isForceRequest, rateLimited } from '@/lib/server/rateLimit'
import { toAdapterError } from '@/adapters/errors'
import type { AdapterId } from '@/adapters/types'

/** Runs one protocol adapter with the server context (RPC URLs stay on the server). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (await rateLimited(req, res, 'adapters')) return
  const id = req.query.id
  const adapter = typeof id === 'string' ? adapters.find(a => a.id === id) : undefined
  if (!adapter) {
    return res.status(404).json({ error: 'Unknown adapter' })
  }
  res.setHeader('Content-Type', 'application/json')
  try {
    const { result, fetchedAt, stale } = await runAdapterOnServer(adapter.id as AdapterId, { force: isForceRequest(req) })
    return res.status(200).send(serializeAdapterResult(result, fetchedAt, stale))
  } catch (error) {
    const adapterError = toAdapterError(error, adapter.sources[0])
    console.error(`Adapter ${adapter.id} failed`, adapterError)
    // 502: the adapter's upstream source failed. The body carries the categorized error.
    return res.status(502).send(serializeAdapterError(adapterError))
  }
}
