import { memoize } from 'lodash'
import type { PublicClient } from 'viem'
import { getPublicClient } from 'wagmi/actions'
import { wagmiconfig } from '@/wagmiconfig'
import getSupportedChainIds from '@/utils/getSupportedChainIds'
import { AdapterError } from '../errors'
import { fetchJson } from '../fetchJson'
import type { BaseAdapterContext } from '../types'

/** Browser context: same RPC transports as the rest of the app (wagmi config). */
export const getBrowserContext = memoize((): BaseAdapterContext => ({
  chainIds: getSupportedChainIds(),
  getClient: (chainId: number) => {
    const client = getPublicClient(wagmiconfig, { chainId: chainId as (typeof wagmiconfig)['chains'][number]['id'] })
    if (!client) {
      throw new AdapterError('endpoint_gone', `No RPC client for chain ${chainId}`)
    }
    return client as PublicClient
  },
  fetchJson,
}))
