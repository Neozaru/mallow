import { gnosis } from 'viem/chains'
import sexyDaiAbi from '@/abis/sexyDaiAbi'
import { AdapterError } from '../errors'
import type { ProtocolAdapter } from '../types'

const SDAI_GNOSIS = '0xaf204776c7245bF4147c2612BF6e5972Ee483701'

/**
 * sDAI on Gnosis (ERC-4626 over xDAI, earning the Sky Savings Rate bridged from mainnet).
 * APY = SSR APY (from the sky-ssr adapter). rateToPrincipal = totalAssets / totalSupply.
 */
export const sdaiGnosisAdapter: ProtocolAdapter = {
  id: 'sdai-gnosis',
  protocol: 'dsr',
  sources: [`gnosis:${SDAI_GNOSIS} totalSupply/totalAssets`],
  dependsOn: ['sky-ssr'],
  async fetchOpportunities(ctx) {
    if (!ctx.chainIds.includes(gnosis.id)) {
      return { opportunities: [], partialFailures: [] }
    }
    const ssrApy = ctx.deps['sky-ssr']?.[0]?.apy
    if (ssrApy === undefined) {
      throw new AdapterError('unexpected', 'sky-ssr dependency unavailable: no rate for sDAI')
    }
    const [totalSupply, totalAssets] = await ctx.getClient(gnosis.id).multicall({
      contracts: [
        { address: SDAI_GNOSIS, abi: sexyDaiAbi, functionName: 'totalSupply' },
        { address: SDAI_GNOSIS, abi: sexyDaiAbi, functionName: 'totalAssets' },
      ],
      allowFailure: false,
    })
    if (!totalSupply || !totalAssets) {
      throw new AdapterError('unexpected', `sDAI totalSupply=${totalSupply} totalAssets=${totalAssets}`)
    }
    const rateToPrincipal = Number(totalAssets * BigInt(1e18) / totalSupply) / 1e18
    return {
      opportunities: [{
        id: 'sexy-dai',
        symbol: 'sDAI',
        platform: 'dsr',
        poolName: 'DAI Savings',
        poolAddress: SDAI_GNOSIS,
        poolTokenAddress: SDAI_GNOSIS,
        poolTokenDecimals: 18,
        chainId: gnosis.id,
        apy: ssrApy,
        rateToPrincipal,
        type: 'onchain',
        metadata: { link: 'https://agavefinance.eth.limo/sdai/' },
      }],
      partialFailures: [],
    }
  },
}
