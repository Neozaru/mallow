import { mainnet, optimism } from 'viem/chains'
import { describe, expect, it } from 'vitest'
import { etherfiLiquidAdapter } from '@/adapters/etherfi-liquid'
import type { AdapterContext, Opportunity } from '@/adapters/types'
import { positionFromBalance } from './positionFromBalance'
import { getPositionCurrency, toUsd } from './positionCurrency'

const DAY = 86_400
const ACCOUNT = '0x0000000000000000000000000000000000000001'
const RATES = { EUR: 1.2, JPY: 0.0065, BTC: 60_000 }

/** A Midas feed with one price every `stepDays`, the last one set today: 1.00 € growing by 0.001 € a day. */
function midasClient(stepDays: number, rounds = 40) {
  const now = Math.floor(Date.now() / 1000)
  const round = (id: bigint) => {
    const age = (rounds - Number(id)) * stepDays
    const price = BigInt(Math.round((1.1 - age * 0.001) * 1e8))
    return [id, price, BigInt(now - age * DAY), BigInt(now - age * DAY), id] as const
  }
  const reads: Record<string, unknown> = { decimals: undefined, description: 'weEUR/EUR', latestRoundData: round(BigInt(rounds)) }
  return {
    readContract: async ({ address, functionName }: { address: string; functionName: string }) =>
      functionName === 'decimals' ? (address.startsWith('0xcC47') ? 18 : 8) : reads[functionName],
    multicall: async ({ contracts }: { contracts: { args: [bigint] }[] }) => contracts.map(c => round(c.args[0])),
  }
}

async function fetchEurVault(stepDays: number): Promise<Opportunity> {
  const client = midasClient(stepDays)
  // Optimism only, and no Veda accountant in the fake client: Liquid USD fails on its own and Liquid EUR stays.
  const ctx = { chainIds: [optimism.id], getClient: () => client, fetchJson: undefined, deps: {} } as unknown as AdapterContext
  const { opportunities, partialFailures } = await etherfiLiquidAdapter.fetchOpportunities(ctx)
  expect(partialFailures.map(f => f.chainId)).toEqual([optimism.id])
  return opportunities[0] as Opportunity
}

describe('ether.fi Liquid EUR', () => {
  it('counts a position in euros and converts it to USD', async () => {
    const opportunity = await fetchEurVault(1)
    const position = positionFromBalance(opportunity, ACCOUNT, BigInt(100) * BigInt(10) ** BigInt(18))
    expect(position.balanceUnderlying).toBeCloseTo(110) // 100 weEUR at 1.10 €
    const currency = getPositionCurrency(position)
    expect(currency).toBe('EUR')
    expect(toUsd(position.balanceUnderlying, currency, RATES)).toBeCloseTo(132)
  })

  it.each([1, 4])('measures the APY between two prices at least 30 days apart (a price every %i days)', async stepDays => {
    const { apy } = await fetchEurVault(stepDays)
    const days = Math.ceil(30 / stepDays) * stepDays
    expect(apy).toBeCloseTo(Math.pow(1.1 / (1.1 - days * 0.001), 365 / days) - 1, 6)
  })

  it('fails when no vault of the enabled chains can be read', async () => {
    const ctx = { chainIds: [mainnet.id], getClient: () => midasClient(1), deps: {} } as unknown as AdapterContext
    // Only Liquid USD is on Ethereum, and the fake client has no accountant.
    await expect(etherfiLiquidAdapter.fetchOpportunities(ctx)).rejects.toThrow()
  })
})

describe('getPositionCurrency', () => {
  it('reads the currency of the symbol, USD when it has none', () => {
    expect(getPositionCurrency({ type: 'onchain', symbol: 'EURC' })).toBe('EUR')
    expect(getPositionCurrency({ type: 'onchain', symbol: 'USDC' })).toBe('USD')
    expect(getPositionCurrency({ type: 'onchain', symbol: 'DAI' })).toBe('USD')
    expect(getPositionCurrency({ type: 'manual', symbol: 'My BTC bag' })).toBe('USD')
    expect(getPositionCurrency({ type: 'manual', symbol: 'Livret EUR' })).toBe('EUR')
  })
})
