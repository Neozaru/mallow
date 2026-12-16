import { rateLimited } from '@/lib/server/rateLimit'
import forwardAxiosError from '@/utils/forwardAxiosError'
import axios from 'axios'
import _ from 'lodash'

export default async function handler(req, res) {
  if (await rateLimited(req, res, 'exchanges')) return
  const { endpoint } = req.query
  const url = `https://api.coinbase.com/api/v3/brokerage/${endpoint.join('/')}`
  const headersToPass = _.pick(req.headers, 'authorization')
  try {
    const apiRes = await axios(
      {
        params: req.params,
        method: req.method,
        url,
        maxBodyLength: Infinity,
        headers: {
          ...headersToPass,
          "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36",
          'Content-Type': 'application/json', 
          'Accept': 'application/json'
        },
        data: req.method === 'POST' ? req.body : undefined
      }
    )
    res.status(200).json(apiRes.data)
  } catch (error) {
    // Never log the error object: its config holds the API key and signature.
    console.error('ERROR CB', axios.isAxiosError(error) ? `${error.response?.status} ${error.message}` : 'unknown error')
    return forwardAxiosError(res, error)
  }
}
