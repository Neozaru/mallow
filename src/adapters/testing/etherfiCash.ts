/**
 * Live check of what ether.fi Liquid positions of ether.fi Cash accounts are read from, as a row of the adapter report,
 * so protocol-watch reports a breakage. Not part of the adapter's own run: Explore doesn't depend on it. Read-only.
 */
import { erc20Abi, type Address } from 'viem'
import { optimism } from 'viem/chains'
import { createServerContext, getServerClient } from '../context/server'
import { CASH_SPOKE, etherfiLiquidAdapter, readCashReserves } from '../etherfi-liquid'
import type { StockCheck } from './stocks'

/** No one's account. */
const MADE_UP: Address = '0x1111111111111111111111111111111111111111'

export const etherfiCashCheck: StockCheck = {
  id: 'etherfi-cash',
  files: 'src/adapters/etherfi-liquid/index.ts',
  sources: [`${optimism.id}:${CASH_SPOKE} getReserve/getUserSuppliedAssets`],
  async run() {
    const client = getServerClient(optimism.id)
    // Throws if a vault token has no reserve.
    const reserves = await readCashReserves(client)
    const failures: string[] = []
    for (const { token, decimals } of reserves) {
      const expected = await client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' })
      if (decimals !== expected) failures.push(`reserve of ${token} has ${decimals} decimals, the token ${expected}`)
    }
    // Every read of a position, for an account that has none.
    await etherfiLiquidAdapter.fetchPositions!(createServerContext(), [MADE_UP])
    return { count: reserves.length, failures, warnings: [] }
  },
}
