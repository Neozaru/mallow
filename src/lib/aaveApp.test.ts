import { describe, expect, it, vi } from 'vitest'
import { arbitrum } from 'viem/chains'
import { aaveAppAdapter, perSecondRateToApy } from '@/adapters/aave-app'
import type { BaseAdapterContext } from '@/adapters/types'

// Offline (the live contract test can't cover a position: no real account address goes in the repo).

const RAY = BigInt(10) ** BigInt(27)
const RATE = BigInt('1000000001922394148741344865')
const HOLDER = '0x1111111111111111111111111111111111111111'
const EMPTY = '0x2222222222222222222222222222222222222222'

/** Context whose vault knows one holder; other accounts have balance 0 and rate 0, like the contract. */
function context(multicall = vi.fn(async ({ contracts }) => contracts.map(({ functionName, args }) => {
  const holds = args[0] === HOLDER
  if (functionName === 'getUserBalance') return holds ? BigInt(1500) * RAY : BigInt(0)
  return holds ? { perSecondRate: RATE, id: BigInt(3) } : { perSecondRate: BigInt(0), id: BigInt(0) }
}))): BaseAdapterContext {
  const client = { readContract: vi.fn(async () => 27), multicall }
  return { chainIds: [arbitrum.id], getClient: () => client, fetchJson: vi.fn() } as unknown as BaseAdapterContext
}

describe('aave-app', () => {
  it('compounds the per-second rate into an APY', () => {
    expect(perSecondRateToApy(RATE)).toBeCloseTo(0.0625, 6)
    expect(perSecondRateToApy(RAY)).toBe(0)
    // 0 is what an account without a position has: not a rate (it would compound to -100 %).
    expect(() => perSecondRateToApy(BigInt(0))).toThrow('below 1 RAY')
  })

  it('returns a position only for accounts with a balance', async () => {
    const positions = await aaveAppAdapter.fetchPositions!(context(), [EMPTY, HOLDER])
    expect(positions).toEqual([{
      accountAddress: HOLDER,
      chainId: arbitrum.id,
      poolTokenAddress: '0x893cd19936E606B6bEaB03580Af4518Ec2BD0599',
      balance: BigInt(1500) * RAY,
      poolTokenDecimals: 27,
      apy: perSecondRateToApy(RATE),
    }])
  })

  it('throws when a read fails, instead of returning no position', async () => {
    const failing = vi.fn(async () => { throw new Error('rpc down') })
    await expect(aaveAppAdapter.fetchPositions!(context(failing), [HOLDER])).rejects.toThrow('rpc down')
  })
})
