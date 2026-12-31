import { describe, expect, it } from 'vitest'
import { optimism } from 'viem/chains'
import { etherfiLiquidAdapter } from '@/adapters/etherfi-liquid'
import type { BaseAdapterContext, Opportunity } from '@/adapters/types'
import type { PositionEntry } from '@/pages/api/positions/[id]'
import { addSuppliedPositions } from './addSuppliedPositions'
import { positionFromBalance } from './positionFromBalance'

// Offline. Made-up accounts.

const USD_VAULT = '0x08c6F91e2B681FaF5e17227F2a44C307b3C1364C'
const EUR_TOKEN = '0xcC476B1a49bcDf5192561e87b6Fb8ea78aa28C13'
const OTHER_TOKEN = '0x3333333333333333333333333333333333333333'
const HOLDER = '0x1111111111111111111111111111111111111111'
const EMPTY = '0x2222222222222222222222222222222222222222'

const usd = (amount: number) => BigInt(amount) * BigInt(10) ** BigInt(6)
const eur = (amount: number) => BigInt(amount) * BigInt(10) ** BigInt(18)

type Call = { functionName: string; args: readonly [bigint, string?] }

/**
 * A Spoke with these reserves, and what HOLDER supplied in each, plus both vaults (share price 1.2 and 1.1).
 * `failing`: the read that throws. `priceAge`: days since the last EUR price.
 */
function context({ reserves = [OTHER_TOKEN, USD_VAULT, EUR_TOKEN], supplied = {} as Record<number, bigint>, failing = '', priceAge = 0 } = {}) {
  const now = Math.floor(Date.now() / 1000)
  const round = (id: bigint) => {
    const time = BigInt(now - (priceAge + 100 - Number(id)) * 86_400)
    return [id, BigInt(110_000_000) - (BigInt(100) - id) * BigInt(100_000), time, time, id] as const
  }
  const fail = (functionName: string) => {
    if (functionName === failing) throw new Error('rpc down')
  }
  const client = {
    getBlock: async ({ blockNumber = BigInt(10_000_000) } = {}) => ({ number: blockNumber, timestamp: blockNumber * BigInt(2) }),
    readContract: async ({ address, functionName }: { address: string; functionName: string }) => {
      fail(functionName)
      if (functionName === 'getReserveCount') return BigInt(reserves.length)
      if (functionName === 'decimals') return address === USD_VAULT ? 6 : address === EUR_TOKEN ? 18 : address.startsWith('0xc315') ? 6 : 8
      if (functionName === 'getRate') return BigInt(1_200_000)
      if (functionName === 'description') return 'weEUR/EUR'
      return round(BigInt(100))
    },
    multicall: async ({ contracts }: { contracts: Call[] }) => contracts.map(({ functionName, args: [id, user] }) => {
      fail(functionName)
      if (functionName === 'getReserve') return { underlying: reserves[Number(id)], decimals: reserves[Number(id)] === USD_VAULT ? 6 : 18 }
      if (functionName === 'getUserSuppliedAssets') return user === HOLDER ? supplied[Number(id)] ?? BigInt(0) : BigInt(0)
      return round(id)
    }),
  }
  return { chainIds: [optimism.id], getClient: () => client, fetchJson: undefined } as unknown as BaseAdapterContext
}

const fetchPositions = (ctx: BaseAdapterContext, accounts: `0x${string}`[] = [EMPTY, HOLDER]) =>
  etherfiLiquidAdapter.fetchPositions!(ctx, accounts)

describe('ether.fi Cash: what the Spoke holds for an account', () => {
  it('reads both vaults, only for accounts that supplied them', async () => {
    const positions = await fetchPositions(context({ supplied: { 1: usd(500), 2: eur(70) } }))
    expect(positions).toMatchObject([
      { accountAddress: HOLDER, chainId: optimism.id, poolTokenAddress: USD_VAULT, balance: usd(500), poolTokenDecimals: 6 },
      { accountAddress: HOLDER, chainId: optimism.id, poolTokenAddress: EUR_TOKEN, balance: eur(70), poolTokenDecimals: 18 },
    ])
  })

  it('gives nothing for accounts that supplied nothing', async () => {
    expect(await fetchPositions(context())).toEqual([])
  })

  it('finds a reserve by its token, not its number', async () => {
    // Reserve 0 now holds another token: its amount is not Liquid USD.
    const positions = await fetchPositions(context({ reserves: [OTHER_TOKEN, EUR_TOKEN, USD_VAULT], supplied: { 0: usd(999), 2: usd(5) } }))
    expect(positions.map(p => [p.poolTokenAddress, p.balance])).toEqual([[USD_VAULT, usd(5)]])
  })

  it('throws when a vault token has no reserve', async () => {
    await expect(fetchPositions(context({ reserves: [OTHER_TOKEN, EUR_TOKEN], supplied: { 0: usd(999) } }))).rejects.toThrow('no reserve')
  })

  it.each(['getReserveCount', 'getReserve', 'getUserSuppliedAssets'])('throws when %s fails, instead of returning nothing', async failing => {
    await expect(fetchPositions(context({ failing }))).rejects.toThrow('rpc down')
  })

  it('needs the EUR price only for supplied Liquid EUR', async () => {
    const stopped = { priceAge: 30 }
    expect(await fetchPositions(context({ ...stopped, supplied: { 1: usd(5) } }))).toHaveLength(1)
    await expect(fetchPositions(context({ ...stopped, supplied: { 2: eur(5) } }))).rejects.toThrow('unusable price')
  })
})

const vault = (poolTokenAddress: string, chainId: number) => ({
  id: `etherfi-liquid-${chainId}`, chainId, poolTokenAddress, poolTokenDecimals: 6, rateToPrincipal: 1.2,
}) as Opportunity & YieldOpportunityOnChain
const onOptimism = vault(USD_VAULT, optimism.id)
const onEthereum = vault(USD_VAULT, 1)
const entry: PositionEntry = {
  accountAddress: HOLDER, chainId: optimism.id, poolTokenAddress: USD_VAULT, balance: usd(100).toString(), poolTokenDecimals: 6, apy: 0.05,
}
const amounts = (positions: YieldPositionOnChain[]) => positions.filter(p => p.balance > 0).map(p => [p.chainId, p.balanceUnderlying])

describe('ether.fi Cash: one row per account and vault', () => {
  const held = (amount: number) => positionFromBalance(onOptimism, HOLDER, usd(amount))

  it('shows tokens that are only in the Spoke', () => {
    expect(amounts(addSuppliedPositions([held(0)], [entry], [onOptimism]))).toEqual([[optimism.id, 120]])
  })

  it('shows tokens that are only at the address', () => {
    expect(amounts(addSuppliedPositions([held(50)], [], [onOptimism]))).toEqual([[optimism.id, 60]])
  })

  it('sums both in one row', () => {
    const rows = addSuppliedPositions([held(50)], [entry], [onOptimism])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ balance: usd(150), formattedBalance: '150', balanceUnderlying: 180 })
  })

  it('shows no row with neither', () => {
    expect(amounts(addSuppliedPositions([held(0)], [], [onOptimism]))).toEqual([])
  })

  it('adds only to the same account and chain', () => {
    const other = positionFromBalance(onOptimism, EMPTY, usd(10))
    const ethereum = positionFromBalance(onEthereum, HOLDER, usd(10))
    expect(amounts(addSuppliedPositions([other, ethereum, held(0)], [entry], [onOptimism, onEthereum])))
      .toEqual([[optimism.id, 12], [1, 12], [optimism.id, 120]])
  })

  it('leaves out the Optimism rows when the Spoke read failed, rather than show a part', () => {
    const ethereum = positionFromBalance(onEthereum, HOLDER, usd(10))
    expect(amounts(addSuppliedPositions([held(50), ethereum], undefined, [onOptimism, onEthereum]))).toEqual([[1, 12]])
  })

  it('shows what is supplied when no balance was read', () => {
    expect(amounts(addSuppliedPositions([], [entry], [onOptimism]))).toEqual([[optimism.id, 120]])
  })
})
