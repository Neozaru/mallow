import { getServerClient } from '@/adapters/context/server'
import { ethers } from 'ethers'
import { memoize } from 'lodash'

/**
 * ethers provider that sends its requests through the viem client of the chain, so it gets the same RPC URLs,
 * timeouts and fallbacks. ethers' own provider waits 2 minutes for an RPC that doesn't answer, and tries to detect the
 * network again and again. Server-side only (the RPC URL holds the API key). Used by src/lib/getAaveReserves.ts.
 */
class ViemProvider extends ethers.providers.StaticJsonRpcProvider {
  constructor(private readonly chainId: number) {
    super('', chainId)
  }

  send(method: string, params: unknown[]) {
    return getServerClient(this.chainId).request({ method, params } as never)
  }
}

const getRpcProviderForChain = memoize((chainId: number) => new ViemProvider(chainId))

export default getRpcProviderForChain
