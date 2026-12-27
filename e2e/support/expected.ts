import { expect } from '@playwright/test'
import getChainName from '@/utils/getChainName'
import type { Row } from './app'

type Opportunity = { poolName: string; chainId: number; poolTokenAddress: string }
type Position = { account: string; adapter: string; chainId: number; token: string; amount: number }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The app hides positions under $1. */
export const isShown = (position: Position) => position.amount >= 2

/** The table must have a row for this position, with this amount. `tolerance` is a fraction. */
export function expectPosition(rows: Row[], position: Position, opportunities: Opportunity[], tolerance: number) {
  const { account, adapter, chainId, token, amount } = position
  const opportunity = opportunities.find(o => o.chainId === chainId && same(o.poolTokenAddress, token))
  const name = `${adapter} ${token} on ${getChainName(chainId)} for ${account}`
  expect(opportunity, `${name}: the adapter no longer lists this pool`).toBeDefined()
  const candidates = rows.filter(row =>
    row.pool === opportunity!.poolName &&
    row.images.includes(getChainName(chainId)) &&
    (!row.account || same(row.account, account)))
  expect(candidates.length, `${name}: position missing from the page ("${opportunity!.poolName}")`).toBeGreaterThan(0)
  // The amount is shown in tokens (rounded), or in shares with the $ value next to it, depending on the protocol.
  const shown = candidates.flatMap(row => [row.tokens, row.usd]).filter(Number.isFinite)
  const closest = shown.sort((a, b) => Math.abs(a - amount) - Math.abs(b - amount))[0]
  expect(Math.abs(closest - amount), `${name}: the page shows ${closest}, the chain says ${amount}`)
    .toBeLessThanOrEqual(1 + amount * tolerance)
}

/** The total and the average APY in the header must match the rows. */
export function expectTotals(rows: Row[], total: number, apy: number) {
  const sum = rows.reduce((acc, row) => acc + row.usd, 0)
  // Each row is rounded to $1.
  expect(Math.abs(total - sum), `the total shows $${total} but the rows add up to $${sum}`).toBeLessThanOrEqual(1 + rows.length / 2)
  // A "Zap" button replaces the APY of idle stablecoins on Base (0 %).
  const average = rows.reduce((acc, row) => acc + (Number.isFinite(row.apy) ? row.apy : 0) * row.usd, 0) / sum
  expect(Math.abs(apy - average), `the average APY shows ${apy}% but the rows give ${average.toFixed(2)}%`).toBeLessThanOrEqual(0.05)
}
