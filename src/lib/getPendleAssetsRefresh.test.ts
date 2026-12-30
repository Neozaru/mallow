// Apart from getPendleAssets.test.ts, which mocks axiosGetCached: here its cache is under test.
import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import getPendleAssets from './getPendleAssets'

const HOUR_MS = 3_600_000
const START = new Date('2026-12-29T12:00:00Z')

const address = (digit: string) => `0x${digit.repeat(40)}`

const market = (chainId: number, digit: string, expiry: string) => ({
  name: 'aUSDC',
  address: address(digit),
  expiry,
  pt: `${chainId}-${address(digit)}`,
  yt: `${chainId}-${address('d')}`,
  sy: `${chainId}-${address('e')}`,
  underlyingAsset: `${chainId}-${address('f')}`,
})

const prices = (impliedApy: number, ptToUnderlyingTokenRate: number) => ({
  underlyingTokenToPtRate: 1 / ptToUnderlyingTokenRate,
  ptToUnderlyingTokenRate,
  underlyingTokenToYtRate: 50,
  ytToUnderlyingTokenRate: 0.02,
  impliedApy,
})

/** What Pendle's API answers now. */
let pendle: {
  active: ReturnType<typeof market>[];
  inactive: ReturnType<typeof market>[];
  prices: Record<string, ReturnType<typeof prices>>;
}

// Each test has its own chain: the cache is kept by URL, across tests.
const read = async (chainId: number) => {
  const { assets, failures } = await getPendleAssets({ symbols: ['USDC'], chainIds: [chainId] })
  expect(failures).toEqual([])
  return assets
}

describe('getPendleAssets, read again at each refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START })
    vi.spyOn(axios, 'get').mockImplementation(async url => {
      if (url.endsWith('/markets/active')) return { data: { markets: pendle.active } }
      if (url.endsWith('/markets/inactive')) return { data: { markets: pendle.inactive } }
      const priced = url.match(/\/markets\/(0x\w+)\/swapping-prices$/)?.[1]
      if (priced && pendle.prices[priced]) return { data: pendle.prices[priced] }
      throw new Error(`unexpected ${url}`)
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const expired = (chainId: number) => market(chainId, 'a', '2026-06-25T00:00:00.000Z')
  const listed = (chainId: number) => market(chainId, 'b', '2027-06-24T00:00:00.000Z')

  it('has a new market when it is listed before the first read', async () => {
    pendle = { active: [listed(1)], inactive: [expired(1)], prices: { [address('b')]: prices(0.05, 0.975) } }
    const assets = await read(1)
    expect(assets.map(asset => asset.info.address)).toEqual([address('b'), address('a')])
    expect(assets[0]).toMatchObject({ isActive: true, rates: { impliedApy: 0.05, ptToUnderlyingTokenRate: 0.975 } })
  })

  it('has a new market at a refresh after it is listed', async () => {
    pendle = { active: [], inactive: [expired(8453)], prices: {} }
    expect(await read(8453)).toHaveLength(1)

    vi.setSystemTime(START.getTime() + HOUR_MS)
    pendle = { active: [listed(8453)], inactive: [expired(8453)], prices: { [address('b')]: prices(0.05, 0.975) } }
    const assets = await read(8453)
    expect(assets.map(asset => asset.info.address)).toContain(address('b'))
  })

  it('has the current APY and rate of an active market at a later refresh', async () => {
    pendle = { active: [listed(42161)], inactive: [], prices: { [address('b')]: prices(0.05, 0.975) } }
    expect((await read(42161))[0]).toMatchObject({ rates: { impliedApy: 0.05 } })

    vi.setSystemTime(START.getTime() + HOUR_MS)
    pendle.prices = { [address('b')]: prices(0.08, 0.963) }
    expect((await read(42161))[0]).toMatchObject({ rates: { impliedApy: 0.08, ptToUnderlyingTokenRate: 0.963 } })
  })
})
