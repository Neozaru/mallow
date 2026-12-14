import { createPublicClient, http, type PublicClient } from 'viem'
import mallowConfig from '@/mallow.config'
import { getSSRData } from '@/lib/getSSRData'
import getPendleAssets from '@/lib/getPendleAssets'
import { AdapterError, toAdapterError } from '../errors'
import { fetchJson } from '../fetchJson'
import type { BaseAdapterContext, FetchJsonInit } from '../types'

/**
 * Node equivalents of the app's own API routes (src/pages/api), so adapters that go through
 * the intermediate server can run in tests. They call the same lib function the route calls.
 */
const internalRoutes: Record<string, (params: URLSearchParams) => Promise<unknown>> = {
  '/api/defi/sky/overall': () => getSSRData(),
  '/api/defi/pendle/assets': params => getPendleAssets({
    symbols: (params.get('symbols') || '').split(','),
    chainIds: (params.get('chainIds') || '').split(',').map(Number),
  }),
}

async function nodeFetchJson<T>(url: string, init?: FetchJsonInit): Promise<T> {
  if (!url.startsWith('/')) {
    return fetchJson<T>(url, init)
  }
  const [path, query = ''] = url.split('?')
  const route = internalRoutes[path]
  if (!route) {
    throw new AdapterError('unexpected', `No Node mapping for internal route ${path} (add it to testing/nodeContext.ts)`)
  }
  try {
    return await route(new URLSearchParams(query)) as T
  } catch (error) {
    throw toAdapterError(error, path)
  }
}

const chainsWithoutRpcEnv = new Set<number>()
const clients = new Map<number, PublicClient>()

function getClient(chainId: number): PublicClient {
  const cached = clients.get(chainId)
  if (cached) return cached
  const chain = mallowConfig.enabledChains.find(c => c.id === chainId)
  if (!chain) {
    throw new AdapterError('unexpected', `Chain ${chainId} is not enabled in mallow.config`)
  }
  const rpcUrl = mallowConfig.chains[chainId]?.rpcUrl
  if (!rpcUrl) {
    chainsWithoutRpcEnv.add(chainId) // falls back to the chain's public RPC
  }
  const client = createPublicClient({
    chain,
    transport: http(rpcUrl || undefined, { timeout: 30_000, retryCount: 1 }),
    batch: { multicall: true },
  }) as PublicClient
  clients.set(chainId, client)
  return client
}

export function createNodeContext(): BaseAdapterContext {
  return {
    chainIds: mallowConfig.enabledChains.map(c => c.id),
    getClient,
    fetchJson: nodeFetchJson,
  }
}

export function getChainsWithoutRpcEnv(): number[] {
  return [...chainsWithoutRpcEnv]
}
