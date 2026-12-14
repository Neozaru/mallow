import { find } from 'lodash'
import type { Address } from 'viem'
import { base, mainnet } from 'viem/chains'
import { assertShape } from '../errors'
import type { Opportunity, ProtocolAdapter } from '../types'

// Goes through the app's own route (upstream has no CORS): src/pages/api/defi/sky/overall.ts
const ROUTE = '/api/defi/sky/overall'
const UPSTREAM = 'https://info-sky.blockanalitica.com/api/v1/overall/?format=json'

const sUSDS: { chainId: number; address: Address }[] = [
  { chainId: mainnet.id, address: '0xa3931d71877c0e7a3148cb7eb4463524fec27fbd' },
  { chainId: base.id, address: '0x5875eee11cf8398102fdad704c9e96607675467a' },
]

type SkyOverallItem = Record<string, string | number>

function readField(items: SkyOverallItem[], field: string): number {
  const item = find(items, o => Object.prototype.hasOwnProperty.call(o, field))
  const value = item ? parseFloat(String(item[field])) : NaN
  assertShape(Number.isFinite(value), `field ${field} missing or not a number`, UPSTREAM)
  return value
}

/**
 * Sky Savings Rate (sUSDS). Not listed in Explore: its output is used by the sUSDS balances
 * and as the native rate of USDS / sDAI in other adapters.
 */
export const skySsrAdapter: ProtocolAdapter = {
  id: 'sky-ssr',
  protocol: 'ssr',
  sources: [UPSTREAM],
  listed: false,
  async fetchOpportunities(ctx) {
    const items = await ctx.fetchJson<SkyOverallItem[]>(ROUTE)
    assertShape(Array.isArray(items), 'response is not an array', UPSTREAM)
    const apy = readField(items, 'sky_savings_rate_apy') // already an APY fraction (0.038 = 3.8 %)
    const sUSDSPriceUsd = readField(items, 'susds_price_usd')

    const opportunities: Opportunity[] = sUSDS
      .filter(({ chainId }) => ctx.chainIds.includes(chainId))
      .map(({ chainId, address }) => ({
        id: `ssr-${chainId}`,
        symbol: 'USDS',
        poolName: 'sUSDS',
        platform: 'ssr',
        type: 'onchain',
        chainId,
        poolTokenAddress: address,
        poolAddress: address,
        poolTokenDecimals: 18,
        apy,
        rateToPrincipal: sUSDSPriceUsd, // USDS ≈ 1 USD
        metadata: { link: 'https://app.sky.money/?widget=savings' },
      }))
    return { opportunities, partialFailures: [] }
  },
}
