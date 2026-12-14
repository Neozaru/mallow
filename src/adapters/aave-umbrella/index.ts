import type { Address } from 'viem'
import { mainnet } from 'viem/chains'
import aaveDataAggregationHelperAbi from '@/abis/aaveDataAggregationHelper.abi'
import { isStablecoin } from '@/lib/isStablecoin'
import { aaveChainNames } from '@/utils/aaveChainNames'
import { assertShape } from '../errors'
import { SECONDS_PER_YEAR } from '../units'
import type { Opportunity, ProtocolAdapter } from '../types'

const HELPER: Address = '0xcc8fd820b1b9c5ebaca8615927f2ffc1f74b9db3'
const HELPER_ARGS: [Address, Address] = ['0xD400fc38ED4732893174325693a63C30ee3881a8', '0x547a514d5e3769680Ce22B2361c10Ea13619e8a9']

/**
 * Aave Umbrella staking (stkaUSDC, stkaUSDT…), mainnet only for now.
 * APY = underlying Aave supply APY (from aave-v3) + emission rate (an APR, added as is, like before).
 */
export const aaveUmbrellaAdapter: ProtocolAdapter = {
  id: 'aave-umbrella',
  protocol: 'aave',
  sources: [`mainnet:${HELPER} getTokensAggregatedData`],
  dependsOn: ['aave-v3'],
  async fetchOpportunities(ctx) {
    const chainId = mainnet.id // TODO change when Umbrella ships to multiple chains
    if (!ctx.chainIds.includes(chainId)) {
      return { opportunities: [], partialFailures: [] }
    }
    const aaveOpportunities = ctx.deps['aave-v3'] ?? []
    const data = await ctx.getClient(chainId).readContract({
      address: HELPER,
      abi: aaveDataAggregationHelperAbi,
      functionName: 'getTokensAggregatedData',
      args: HELPER_ARGS,
    })
    assertShape(Array.isArray(data), 'getTokensAggregatedData did not return an array')

    const opportunities = data.map(({ isStakeConfigured, rewardsTokenData, stakeTokenData, targetLiquidity, totalAssets }): Opportunity | null => {
      if (!isStakeConfigured) {
        return null
      }
      assertShape(rewardsTokenData?.[0]?.rewardTokenData, 'rewardsTokenData[0] missing')
      const stakingApy = (Number(rewardsTokenData[0].maxEmissionPerSecond) * SECONDS_PER_YEAR) / Math.max(Number(targetLiquidity), Number(totalAssets))
      const aaveOpportunity = aaveOpportunities.find(o =>
        o.chainId === chainId &&
        o.poolTokenAddress.toLowerCase() === rewardsTokenData[0].rewardTokenData.token.toLowerCase()
      )
      const symbol = aaveOpportunity?.symbol || rewardsTokenData[0].rewardTokenData.symbol
      if (!isStablecoin(symbol)) {
        return null
      }
      const supplyApy = aaveOpportunity?.apy || 0
      const poolAddress = stakeTokenData.token as Address
      return {
        id: `aave-staked-${symbol.toLowerCase()}`,
        symbol: `stka${symbol}`,
        poolTokenAddress: poolAddress,
        poolAddress,
        poolTokenDecimals: Number(stakeTokenData.decimals),
        platform: 'aave',
        poolName: `Aave Staked ${symbol}`,
        chainId,
        apy: supplyApy + stakingApy,
        // Stake token USD price (8 decimals) used as underlying per share (stablecoins ≈ 1 USD).
        rateToPrincipal: stakeTokenData.price ? Number(stakeTokenData.price) / 1e8 : 1,
        type: 'onchain',
        metadata: {
          link: `https://app.aave.com/staking/?marketName=proto_${aaveChainNames[chainId] || 'mainnet'}_v3`,
        },
      }
    })
    return { opportunities: opportunities.filter((o): o is Opportunity => !!o), partialFailures: [] }
  },
}
