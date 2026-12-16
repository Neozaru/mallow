import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.fn()
vi.mock('axios', () => ({ default: { post: (...a: unknown[]) => post(...a) } }))
vi.mock('./settingsService', () => ({
  default: { getSettings: () => ({ apiKeys: { krakenApiKey: 'key', krakenApiSecret: Buffer.from('secret').toString('base64') } }) },
}))

import { getKrakenBalances } from './getKrakenBalances'

const ok = (result: unknown) => Promise.resolve({ data: { error: [], result } })
const endpointOf = (url: unknown) => String(url).replace('/api/exchanges/kraken', '')

describe('getKrakenBalances', () => {
  beforeEach(() => post.mockReset())

  it('stops paginating when Kraken repeats a cursor', async () => {
    post.mockImplementation((url: string) => {
      const endpoint = endpointOf(url)
      if (endpoint === '/0/private/Balance') return ok({ USDC: '1.5' })
      return ok({ items: [], next_cursor: 'same' })
    })
    await getKrakenBalances()
    const calls = (e: string) => post.mock.calls.filter(([url]) => endpointOf(url) === e).length
    expect(calls('/0/private/Earn/Allocations')).toBe(2)
    expect(calls('/0/private/Earn/Strategies')).toBe(2)
  })

  it('caps pagination when the cursor keeps changing', async () => {
    let n = 0
    post.mockImplementation((url: string) =>
      endpointOf(url) === '/0/private/Balance' ? ok({}) : ok({ items: [], next_cursor: `c${n++}` }))
    await getKrakenBalances()
    expect(post.mock.calls.filter(([url]) => endpointOf(url) === '/0/private/Earn/Allocations').length).toBe(10)
  })

  it('keeps going after a failed call (queue not stuck), with balances only when Earn fails', async () => {
    post.mockImplementation((url: string) =>
      endpointOf(url) === '/0/private/Balance' ? ok({ USDC: '2' }) : Promise.reject(new Error('429')))
    const rows = await getKrakenBalances()
    expect(rows.map(r => r.id)).toEqual(['kraken-spot-USDC'])
    post.mockImplementation((url: string) =>
      endpointOf(url) === '/0/private/Balance' ? ok({ USDC: '3' }) : ok({ items: [], next_cursor: null }))
    expect((await getKrakenBalances()).map(r => r.formattedBalance)).toEqual(['3'])
  })
})
