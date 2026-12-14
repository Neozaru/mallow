import type { Address } from 'viem'
import aaveATokenAbi from '@/abis/aaveAToken.abi'
import stablecoins from '@/constants/stablecoins'
import { aaveMarketChainIds, getAaveReservesForChain } from '@/lib/getAaveReserves'
import { aaveChainNames } from '@/utils/aaveChainNames'
import { assertShape } from '../errors'
import { multicallAllowFailure } from '../onchain'
import { perChain } from '../run'
import { rayAprToApy } from '../units'
import type { Opportunity, ProtocolAdapter } from '../types'

const stablecoinsAaveSymbols = stablecoins.flatMap(symbol => [symbol, `${symbol}.E`, `A${symbol}`]).map(s => s.toLowerCase())

// Used only when the dependency adapter failed (same fallbacks as before the migration).
const FALLBACK_SSR_APY = 0.045
const FALLBACK_SDAI_APY = 0.05

type AaveReserve = {
  id: string;
  symbol: string;
  decimals: number;
  liquidityRate: string; // ray (1e27) APR
  aTokenAddress: Address;
  underlyingAsset: Address;
  interestRateStrategyAddress: Address;
}

/** Aave v3 supply. One UiPoolDataProvider read per chain (ethers provider from mallow.config RPCs). */
export const aaveV3Adapter: ProtocolAdapter = {
  id: 'aave-v3',
  protocol: 'aave',
  sources: ['UiPoolDataProvider.getReservesHumanized (@bgd-labs/aave-address-book markets)'],
  dependsOn: ['sky-ssr', 'sdai-gnosis'],
  staleTimeMs: 600_000,
  async fetchOpportunities(ctx) {
    const ssrApy = ctx.deps['sky-ssr']?.[0]?.apy ?? FALLBACK_SSR_APY
    const sdai = ctx.deps['sdai-gnosis']?.[0]
    const sDaiApy = sdai ? sdai.apy : FALLBACK_SDAI_APY // the raw SSR APY (not × share price)
    const sDaiRate = sdai?.rateToPrincipal ?? 1
    const nativeApy = (symbol: string) => symbol === 'USDS' ? ssrApy : symbol === 'sDAI' ? sDaiApy : 0

    const chainIds = aaveMarketChainIds.filter(id => ctx.chainIds.includes(id))
    const { items, partialFailures } = await perChain(chainIds, async chainId => {
      const reserves = ((await getAaveReservesForChain(chainId)) as unknown as AaveReserve[])
        .filter(r => stablecoinsAaveSymbols.includes(r.symbol.toLowerCase()))
      reserves.forEach(r => assertShape(r.aTokenAddress && r.liquidityRate !== undefined && Number.isFinite(r.decimals),
        `reserve ${r.symbol} on ${chainId} missing aTokenAddress / liquidityRate / decimals`))
      // Pool address (used by swap) via POOL() on the interest rate strategy; falls back to the aToken.
      const pools = await multicallAllowFailure(
        ctx.getClient(chainId),
        reserves.map(r => ({ address: r.interestRateStrategyAddress, abi: aaveATokenAbi, functionName: 'POOL' }))
      )
      return reserves.map((r, i): Opportunity => {
        const spotTokenSymbol = r.symbol.startsWith('A') ? r.symbol.slice(1) : r.symbol
        const poolResult = pools[i]
        return {
          id: r.id,
          symbol: spotTokenSymbol,
          poolTokenAddress: r.aTokenAddress,
          poolAddress: poolResult?.status === 'success' ? poolResult.result as Address : r.aTokenAddress,
          poolTokenDecimals: Number(r.decimals),
          platform: 'aave',
          poolName: `Aave ${spotTokenSymbol}`,
          chainId,
          apy: rayAprToApy(r.liquidityRate) + nativeApy(spotTokenSymbol),
          rateToPrincipal: spotTokenSymbol === 'sDAI' ? sDaiRate : 1, // aTokens rebase
          type: 'onchain',
          metadata: {
            link: `https://app.aave.com/reserve-overview/?underlyingAsset=${r.underlyingAsset}&marketName=proto_${aaveChainNames[chainId] || 'mainnet'}_v3`,
          },
        }
      })
    })
    return { opportunities: items, partialFailures }
  },
}
