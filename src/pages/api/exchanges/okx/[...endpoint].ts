import { rateLimited } from '@/lib/server/rateLimit'
import forwardAxiosError from '@/utils/forwardAxiosError'
import axios from 'axios'
import _ from 'lodash'

const OKX_HEADERS = ['ok-access-key', 'ok-access-sign', 'ok-access-timestamp', 'ok-access-passphrase']

export default async function handler(req, res) {
  if (await rateLimited(req, res, 'exchanges')) return

  // Read-only: balances and rates are GET requests.
  if (req.method !== 'GET') {
    return res.status(405).end()
  }

  const { endpoint } = req.query
  const headersToPass = _.pick(req.headers, OKX_HEADERS)

  const query = req.url.split('?')[1]
  const url = `https://www.okx.com/api/v5/${endpoint.join('/')}${query ? `?${query}` : ''}`
  const headers = {
    'User-Agent': 'axios 0.21.1',
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...headersToPass
  }
  try {
    const apiRes = await axios({
      method: 'GET',
      url,
      maxRedirects: 5,
      headers,
    })
    res.status(200).json(apiRes.data)
  } catch (error) {
    // Never log the error object: its config holds the API key, passphrase and signature.
    console.error('ERROR OKX', axios.isAxiosError(error) ? `${error.response?.status} ${error.message}` : 'unknown error')
    return forwardAxiosError(res, error)
  }
}
