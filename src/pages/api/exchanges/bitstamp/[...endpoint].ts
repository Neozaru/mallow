import { rateLimited } from '@/lib/server/rateLimit'
import bitstampHeaders from '@/utils/bitstampHeaders'
import forwardAxiosError from '@/utils/forwardAxiosError'
import axios from 'axios'
import _ from 'lodash'

export default async function handler(req, res) {
  if (await rateLimited(req, res, 'exchanges')) return
  const { endpoint } = req.query

  const url = `https://www.bitstamp.net/${endpoint.join('/')}/`
  const headersToPass = _.pick(req.headers, Object.values(bitstampHeaders))
  
  const headers = {
    'Accept': 'application/json',
    // Seems to be overriden down the line otherwise
    'Content-Type': '',
    ...headersToPass
  }
  try {

    const axiosParams = {
      method: req.method,
      url,
      maxRedirects: 5,
      headers,
    }
    const apiRes = await axios(axiosParams)
    res.status(200).json(apiRes.data)
  } catch (error) {
    // Never log the error object: its config holds the API key and signature.
    console.error('ERROR BITSTAMP API', axios.isAxiosError(error) ? `${error.response?.status} ${error.message}` : 'unknown error')
    return forwardAxiosError(res, error)
  }
}
