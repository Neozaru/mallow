import { optimism } from 'viem/chains'
import type { PositionEntry } from '@/pages/api/positions/[id]'
import { positionFromBalance } from './positionFromBalance'

/**
 * ether.fi Liquid: adds to the vault tokens each account holds at its address those it has supplied in ether.fi Cash
 * (POST /api/positions/etherfi-liquid), in one row per account and vault.
 *
 * `supplied` undefined: the read failed. What an account has on Optimism, where ether.fi Cash is, is then unknown: those
 * rows are left out rather than shown short.
 */
export function addSuppliedPositions(
  held: YieldPositionOnChain[],
  supplied: PositionEntry[] | undefined,
  opportunities: YieldOpportunityOnChain[],
): YieldPositionOnChain[] {
  if (!supplied) return held.filter(position => position.chainId !== optimism.id)

  const rest = [...supplied]
  const summed = held.map(position => {
    const i = rest.findIndex(entry => entry.accountAddress === position.accountAddress &&
      entry.chainId === position.chainId && entry.poolTokenAddress === position.poolTokenAddress)
    if (i < 0) return position
    const [entry] = rest.splice(i, 1)
    return positionFromBalance(position, position.accountAddress, position.balance + BigInt(entry.balance))
  })
  // No balance read at the address (the balances request failed, and says so): what is supplied still shows.
  const others = rest.flatMap(entry => {
    const opportunity = opportunities.find(o => o.chainId === entry.chainId && o.poolTokenAddress === entry.poolTokenAddress)
    // Without its vault there is no price: the adapter reports that vault as failed.
    return opportunity ? [positionFromBalance(opportunity, entry.accountAddress, BigInt(entry.balance))] : []
  })
  return [...summed, ...others]
}
