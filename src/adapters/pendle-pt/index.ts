import { groupBy } from 'lodash'
import type { Address } from 'viem'
import { arbitrum, base, gnosis, mainnet, optimism, polygon, scroll, sonic, zksync } from 'viem/chains'
import stablecoins from '@/constants/stablecoins'
import { AdapterError, assertShape } from '../errors'
import { readDecimals } from '../onchain'
import type { PendleChainFailure } from '@/lib/getPendleAssets'
import type { Opportunity, PartialFailure, ProtocolAdapter } from '../types'

// Goes through the app's own route (kept as is): src/pages/api/defi/pendle/assets.ts → lib/getPendleAssets.ts
const ROUTE = '/api/defi/pendle/assets'

const pendleChainNames: Record<number, string> = {
  [mainnet.id]: 'ethereum',
  [optimism.id]: 'optimism',
  [arbitrum.id]: 'arbitrum',
  [zksync.id]: 'zksync',
  [base.id]: 'base',
  [polygon.id]: 'polygon',
  [gnosis.id]: 'gnosis',
  [scroll.id]: 'scroll',
  [sonic.id]: 'sonic',
}

type PendleAsset = {
  isActive: boolean;
  chainId: number;
  info: { name: string; address: string; expiry: string; pt: string; underlyingAsset: string };
  rates?: { impliedApy: number; ptToUnderlyingTokenRate: number };
}

const getTokenSymbolFromName = (pendleName: string) => `pt${pendleName.split(' ')[0]}`
const addressFromPendleId = (pendleId: string) => pendleId.split('-')[1] as Address // "<chainId>-<address>"

/** Pendle principal tokens (PT) of stablecoin markets. Expired markets are kept with APY 0. */
export const pendlePtAdapter: ProtocolAdapter = {
  id: 'pendle-pt',
  protocol: 'pendle',
  sources: ['https://api-v2.pendle.finance/core/v1/{chainId}/markets/{active,inactive} (via /api/defi/pendle/assets)'],
  dependsOn: ['aave-umbrella'],
  staleTimeMs: 30_000,
  async fetchOpportunities(ctx) {
    const symbolsFilter = [...stablecoins, ...stablecoins.map(s => `stka${s}`)]
    const response = await ctx.fetchJson<{ assets: PendleAsset[]; failures: PendleChainFailure[] }>(`${ROUTE}?symbols=${symbolsFilter}&chainIds=${ctx.chainIds}`)
    assertShape(Array.isArray(response?.assets) && Array.isArray(response.failures), 'response has no assets/failures arrays', ROUTE)
    const { assets, failures } = response
    const umbrella = ctx.deps['aave-umbrella'] ?? []

    const partialFailures: PartialFailure[] = failures.map(f => ({
      chainId: f.chainId,
      error: new AdapterError(f.kind, `Pendle fetch failed: ${f.message}`, { source: ROUTE }),
    }))
    if (ctx.chainIds.length > 0 && ctx.chainIds.every(id => failures.some(f => f.chainId === id))) {
      throw new AdapterError(failures[0].kind, `Pendle fetch failed on every chain: ${failures[0].message}`, { source: ROUTE })
    }
    const opportunities: Opportunity[] = []
    const assetsByChain = groupBy(assets, 'chainId')
    await Promise.all(Object.entries(assetsByChain).map(async ([chainIdKey, chainAssets]) => {
      const chainId = Number(chainIdKey)
      let decimals: Map<string, number>
      try {
        decimals = await readDecimals(ctx, chainId, chainAssets.map(a => addressFromPendleId(a.info.pt)))
      } catch (error) {
        partialFailures.push({ chainId, error: new AdapterError('transient', `PT decimals() read failed: ${(error as Error).message}`) })
        return
      }
      for (const { info, rates, isActive } of chainAssets) {
        assertShape(info?.address && info.pt && info.underlyingAsset && info.expiry, 'market info missing fields', ROUTE)
        const poolTokenAddress = addressFromPendleId(info.pt)
        const poolTokenDecimals = decimals.get(poolTokenAddress.toLowerCase())
        if (poolTokenDecimals === undefined) {
          partialFailures.push({ chainId, error: new AdapterError('unexpected', `decimals() failed for PT ${poolTokenAddress}`) })
          continue
        }
        if (isActive) assertShape(rates, `rates missing for active market ${info.address}`, ROUTE)
        const [apy, rateToUnderlying] = isActive && rates ? [rates.impliedApy, rates.ptToUnderlyingTokenRate] : [0, 1]
        const matchingUmbrella = umbrella.find(op =>
          op.poolAddress.toLowerCase() === addressFromPendleId(info.underlyingAsset).toLowerCase() &&
          op.chainId === chainId
        )
        opportunities.push({
          id: `pendle-${chainId}-${info.address}`,
          symbol: getTokenSymbolFromName(info.name),
          poolTokenAddress,
          poolAddress: poolTokenAddress,
          poolTokenDecimals,
          platform: 'pendle',
          poolName: info.name,
          chainId,
          apy,
          expiry: new Date(info.expiry),
          type: 'onchain',
          rateToPrincipal: rateToUnderlying * (matchingUmbrella?.rateToPrincipal ?? 1),
          metadata: {
            link: `https://app.pendle.finance/trade/markets/${info.address}?view=pt&chain=${pendleChainNames[chainId]}`,
          },
        })
      }
    }))
    return { opportunities, partialFailures }
  },
}
