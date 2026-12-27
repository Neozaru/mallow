import stablecoins from '@/constants/stablecoins'
import SettingsService from './settingsService'
import axios from 'axios'
import { createHmac } from 'crypto'

const PROXY = '/api/exchanges/okx'
const API_PREFIX = '/api/v5'

type Credentials = { apiKey: string, apiSecret: string, passphrase: string }
type Row = Record<string, string>

// OKX v5 signature: base64(HMAC-SHA256(secret, timestamp + method + requestPath + body)),
// requestPath includes the query string, timestamp is ISO 8601 with milliseconds.
export const signOkxRequest = ({ timestamp, method, requestPath, body = '', apiSecret }: {
  timestamp: string, method: string, requestPath: string, body?: string, apiSecret: string
}) => createHmac('sha256', apiSecret)
  .update(`${timestamp}${method}${requestPath}${body}`)
  .digest('base64')

const sendSignedGet = (path: string, credentials: Credentials) => {
  const timestamp = new Date().toISOString()
  const signature = signOkxRequest({
    timestamp,
    method: 'GET',
    requestPath: `${API_PREFIX}/${path}`,
    apiSecret: credentials.apiSecret
  })
  return axios.get(`${PROXY}/${path}`, {
    headers: {
      'OK-ACCESS-KEY': credentials.apiKey,
      'OK-ACCESS-SIGN': signature,
      'OK-ACCESS-TIMESTAMP': timestamp,
      'OK-ACCESS-PASSPHRASE': credentials.passphrase,
    }
  })
}

// OKX answers HTTP 200 with a non-zero `code` on API errors.
const dataOf = (response: { data?: { code?: string, msg?: string, data?: unknown } }): Row[] => {
  const body = response?.data
  if (!body || body.code !== '0' || !Array.isArray(body.data)) {
    throw new Error(`OKX error ${body?.code ?? 'unknown'}: ${body?.msg ?? ''}`)
  }
  return body.data as Row[]
}

const toNumber = (v: unknown) => {
  const n = parseFloat(v as string)
  return Number.isFinite(n) ? n : 0
}

const isStable = (ccy: string) => stablecoins.includes(ccy)

// Funding account (/asset/balances) and trading account (/account/balance) merged by currency.
export const parseSpotBalances = (
  funding: Row[],
  trading: { details?: Row[] }[]
) => {
  const totals: Record<string, number> = {}
  funding.forEach(b => {
    totals[b.ccy] = (totals[b.ccy] || 0) + toNumber(b.bal)
  })
  trading.forEach(account => {
    const details = Array.isArray(account?.details) ? account.details : []
    details.forEach(d => {
      totals[d.ccy] = (totals[d.ccy] || 0) + toNumber(d.cashBal)
    })
  })
  return Object.entries(totals)
    .filter(([ccy, amount]) => isStable(ccy) && amount > 0)
    .map(([symbol, formattedBalance]) => ({
      platform: 'okx' as const,
      formattedBalance,
      balanceUnderlying: formattedBalance,
      balanceUsd: formattedBalance,
      symbol,
      poolName: `Spot ${symbol}`,
      type: 'exchange' as const,
      apy: 0,
      isSpot: true
    }))
}

// `rates` maps ccy to the Earn APY, already a decimal fraction (0.01 = 1 %).
export const parseEarnBalances = (
  savings: Row[],
  rates: Record<string, number>
) => savings
  .filter(b => isStable(b.ccy) && toNumber(b.amt) > 0)
  .map(b => {
    const formattedBalance = toNumber(b.amt)
    return {
      platform: 'okx' as const,
      formattedBalance,
      balanceUnderlying: formattedBalance,
      symbol: b.ccy,
      poolName: `Earn ${b.ccy}`,
      type: 'exchange' as const,
      apy: rates[b.ccy] ?? 0
    }
  })

// `estRate` of the public lending-rate-summary is the APY (decimal fraction), per the repo owner.
// Falls back to `avgRate` when `estRate` is missing.
export const parseEarnRates = (summary: Row[]): Record<string, number> => {
  const rates: Record<string, number> = {}
  summary.forEach(s => {
    const raw = s.estRate !== undefined && s.estRate !== '' ? s.estRate : s.avgRate
    const rate = parseFloat(raw)
    if (Number.isFinite(rate)) rates[s.ccy] = rate
  })
  return rates
}

const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn()
  } catch (error) {
    // Never log the error object: its config holds the API key and signature.
    console.error(`Error fetching OKX ${label}:`, (error as Error)?.message)
    return fallback
  }
}

export async function getOkxBalances(onFailure?: () => void): Promise<YieldPositionExchange[]> {
  const { okxApiKey, okxApiSecret, okxApiPassphrase } = SettingsService.getSettings().apiKeys
  if (!okxApiKey || !okxApiSecret || !okxApiPassphrase) {
    return []
  }
  const credentials = { apiKey: okxApiKey, apiSecret: okxApiSecret, passphrase: okxApiPassphrase }

  // One failing endpoint must not hide the rows of the others.
  const balanceRows = (label: string, path: string) => safe(label, async () => {
    try {
      return dataOf(await sendSignedGet(path, credentials))
    } catch (error) {
      onFailure?.()
      throw error
    }
  }, [] as Row[])
  const [funding, trading, savings] = await Promise.all([
    balanceRows('funding balances', 'asset/balances'),
    balanceRows('trading balances', 'account/balance'),
    balanceRows('savings balances', 'finance/savings/balance'),
  ])

  const spot = parseSpotBalances(funding, trading as unknown as { details?: Row[] }[])
  const hasEarn = savings.some(b => isStable(b.ccy) && toNumber(b.amt) > 0)
  const rates = hasEarn
    ? await safe('earn rates', async () => parseEarnRates(dataOf(await axios.get(`${PROXY}/finance/savings/lending-rate-summary`))), {} as Record<string, number>)
    : {}

  // Like the other exchanges, rows carry no `id` (not used for exchange positions).
  return [
    ...spot,
    ...parseEarnBalances(savings, rates)
  ] as unknown as YieldPositionExchange[]
}
