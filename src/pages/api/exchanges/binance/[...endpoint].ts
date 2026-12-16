import { rateLimited } from '@/lib/server/rateLimit'
import forwardAxiosError from '@/utils/forwardAxiosError'
import axios from 'axios'
import _ from 'lodash'

export default async function handler(req, res) {
  if (await rateLimited(req, res, 'exchanges')) return

  const { endpoint } = req.query
  const headersToPass = _.pick(req.headers, 'x-mbx-apikey')

  const url = `https://api.binance.com/sapi/${endpoint.join('/')}?${req.url.split('?')[1]}`
  const headers = {
    "User-Agent": "axios 0.21.1",
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    ...headersToPass
  }
  try {
    const apiRes = await axios(
      {
        method: req.method,
        url,
        maxBodyLength: Infinity,
        maxRedirects: 5,
        headers,

      }
    )
    res.status(200).json(apiRes.data)
  } catch (error) {
    // Never log the error object: its config holds the API key and signature.
    console.error('ERROR BINANCE', axios.isAxiosError(error) ? `${error.response?.status} ${error.message}` : 'unknown error')
    return forwardAxiosError(res, error)
  }
}
