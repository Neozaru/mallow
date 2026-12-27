import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHmac } from 'crypto'

const get = vi.fn()
vi.mock('axios', () => ({ default: { get: (...a: unknown[]) => get(...a) } }))
vi.mock('./settingsService', () => ({
  default: { getSettings: () => ({ apiKeys: { okxApiKey: 'key', okxApiSecret: 'secret', okxApiPassphrase: 'pass' } }) },
}))

import { getOkxBalances, parseEarnBalances, parseEarnRates, parseSpotBalances, signOkxRequest } from './getOkxBalances'

const ok = (data: unknown[]) => Promise.resolve({ data: { code: '0', msg: '', data } })

describe('signOkxRequest', () => {
  it('signs timestamp + method + requestPath + body as base64 HMAC-SHA256', () => {
    const expected = createHmac('sha256', 'secret').update('2020-12-08T09:08:57.715ZGET/api/v5/account/balance?ccy=BTC').digest('base64')
    expect(signOkxRequest({
      timestamp: '2020-12-08T09:08:57.715Z', method: 'GET', requestPath: '/api/v5/account/balance?ccy=BTC', apiSecret: 'secret'
    })).toBe(expected)
  })
})

describe('parsing', () => {
  it('merges funding and trading balances by currency and keeps stablecoins only', () => {
    const rows = parseSpotBalances(
      [{ ccy: 'USDT', bal: '10' }, { ccy: 'BTC', bal: '1' }, { ccy: 'USDC', bal: '0' }],
      [{ details: [{ ccy: 'USDT', cashBal: '5.5' }, { ccy: 'ETH', cashBal: '2' }] }]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ platform: 'okx', symbol: 'USDT', poolName: 'Spot USDT', formattedBalance: 15.5, apy: 0, isSpot: true })
  })

  it('uses estRate as APY, falling back to avgRate', () => {
    expect(parseEarnRates([{ ccy: 'USDT', estRate: '0.03', avgRate: '0.02' }, { ccy: 'USDC', estRate: '', avgRate: '0.02' }]))
      .toEqual({ USDT: 0.03, USDC: 0.02 })
  })

  it('builds Earn rows for stablecoins with the rate', () => {
    const rows = parseEarnBalances([{ ccy: 'USDT', amt: '100' }, { ccy: 'BTC', amt: '1' }], { USDT: 0.03 })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ poolName: 'Earn USDT', formattedBalance: 100, apy: 0.03 })
  })
})

describe('getOkxBalances', () => {
  // Braces: a returned function (the mock) would be run by vitest as a cleanup.
  beforeEach(() => { get.mockReset() })

  it('keeps the other rows when one endpoint fails', async () => {
    get.mockImplementation((url: string) => {
      if (url.includes('asset/balances')) return Promise.reject(new Error('boom'))
      if (url.includes('account/balance')) return ok([{ details: [{ ccy: 'USDC', cashBal: '7' }] }])
      if (url.includes('savings/balance')) return ok([{ ccy: 'USDT', amt: '50' }])
      if (url.includes('lending-rate-summary')) return ok([{ ccy: 'USDT', estRate: '0.04' }])
      return Promise.reject(new Error('unexpected'))
    })
    const onFailure = vi.fn()
    const rows = await getOkxBalances(onFailure)
    expect(rows.map(r => r.poolName).sort()).toEqual(['Earn USDT', 'Spot USDC'])
    expect(rows.find(r => r.poolName === 'Earn USDT')?.apy).toBe(0.04)
    expect(onFailure).toHaveBeenCalledOnce()
  })

  it('sends the OK-ACCESS headers on signed calls', async () => {
    get.mockImplementation(() => ok([]))
    await getOkxBalances()
    const headers = get.mock.calls[0][1].headers
    expect(Object.keys(headers).sort()).toEqual(['OK-ACCESS-KEY', 'OK-ACCESS-PASSPHRASE', 'OK-ACCESS-SIGN', 'OK-ACCESS-TIMESTAMP'])
  })
})
