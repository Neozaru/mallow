import type { NextApiRequest, NextApiResponse } from 'next'
import { isCounterName } from '@/lib/counters'
import { rateLimited } from '@/lib/server/rateLimit'
import { countEvent, statsFile } from '@/lib/server/stats'

export const config = { api: { bodyParser: { sizeLimit: '1kb' } } }

/** POST { event: CounterName }, exactly → adds 1 to that counter (ADR 0020). Off: 204 too, and nothing is stored. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  // JSON only: a form of another site can't post it without asking (CORS).
  const isJson = req.headers['content-type']?.startsWith('application/json')
  const body: unknown = req.body
  const event = isJson && typeof body === 'object' && body !== null && Object.keys(body).join() === 'event'
    ? (body as { event: unknown }).event : undefined
  if (!isCounterName(event)) return res.status(400).json({ error: 'Unknown event' })
  if (await rateLimited(req, res, 'stats')) return
  const file = statsFile()
  if (file) {
    try {
      await countEvent(file, event)
    } catch (error) {
      console.error('stats not written:', (error as Error).message.slice(0, 200))
    }
  }
  return res.status(204).end()
}
