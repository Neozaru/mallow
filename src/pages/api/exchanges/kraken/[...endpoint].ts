import { rateLimited } from '@/lib/server/rateLimit'
import forwardAxiosError from '@/utils/forwardAxiosError'
import axios from 'axios'
import type { NextApiRequest, NextApiResponse } from 'next'
import { stringify } from 'querystring'

// Read-only Kraken endpoints, and the body params each one may receive. Anything else is refused,
// so this route can't be used to place orders or move funds, even with a signed request.
const ALLOWED: Record<string, string[]> = {
  '0/private/Balance': [],
  '0/private/BalanceEx': [],
  '0/private/Earn/Allocations': ['hide_zero_allocations', 'converted_asset', 'cursor'],
  '0/private/Earn/Strategies': ['asset', 'lock_type', 'cursor', 'limit'],
}

// Cursors are opaque (maybe base64): allow its alphabet and a generous length. Other values are short words.
const validValue = (key: string, value: unknown) =>
  typeof value === 'string' && (key === 'cursor' ? /^[\w.\-=+/]{1,512}$/ : /^[\w.-]{1,64}$/).test(value)

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (await rateLimited(req, res, 'exchanges')) return
  const endpoint = ([] as string[]).concat(req.query.endpoint ?? []).join('/')
  const allowedParams = ALLOWED[endpoint]
  if (req.method !== 'POST' || !allowedParams) {
    return res.status(404).json({ error: 'Unsupported Kraken endpoint' })
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {}
  const keys = Object.keys(body)
  const validNonce = /^\d+$/.test(String(body.nonce))
  const validParams = keys.every(k => k === 'nonce' || (allowedParams.includes(k) && validValue(k, body[k])))
  if (!validNonce || !validParams) {
    return res.status(400).json({ error: 'Invalid params' })
  }
  try {
    const apiRes = await axios({
      method: 'post',
      url: `https://api.kraken.com/${endpoint}`,
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json',
        'API-Key': req.headers['api-key'],
        'API-Sign': req.headers['api-sign'],
      },
      // Same encoding (and key order) as the client's signature, see getKrakenBalances.
      data: stringify(body),
    })
    res.status(200).json(apiRes.data)
  } catch (error) {
    // Never log the error object: its config holds the API key and signature.
    console.error('ERROR KRAKEN', endpoint, axios.isAxiosError(error) ? `${error.response?.status} ${error.message}` : 'unknown error')
    return forwardAxiosError(res, error)
  }
}
