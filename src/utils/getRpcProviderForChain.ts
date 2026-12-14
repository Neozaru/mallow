import mallowConfig from '@/mallow.config'
import { getRpcUrl } from '@/lib/server/rpc'
import { ethers } from 'ethers'
import { memoize } from 'lodash'

/** Server-side only (the RPC URL holds the API key). Used by src/lib/getAaveReserves.ts. */
const getRpcProviderForChain = memoize(chainId => {
  const chainConfig = mallowConfig.chains[chainId]
  if (!chainConfig) {
    throw new Error(`No config for chain ${chainId}`)
  }
  return new ethers.providers.JsonRpcProvider(getRpcUrl(chainId))
})

export default getRpcProviderForChain
