import { createPublicClient, fallback, http, type PublicClient } from 'viem'
import mallowConfig from '@/mallow.config'
import { getSSRData } from '@/lib/getSSRData'
import getPendleAssets from '@/lib/getPendleAssets'
import { getDedicatedRpcUrl, getRpcUrls } from '@/lib/server/rpc'
import { AdapterError, toAdapterError } from '../errors'
import { fetchJson } from '../fetchJson'
import type { BaseAdapterContext, FetchJsonInit } from '../types'

/**
 * Server context: adapters run in the Next.js server (src/pages/api/adapters/[id].ts) and in the
 * contract tests, through this same code. RPC URLs never leave the server.
 *
 * Node equivalents of the app's own API routes (src/pages/api), so adapters that go through
 * the intermediate server work without an HTTP round trip. They call the same lib function the route calls.
 */
const internalRoutes: Record<string, (params: URLSearchParams) => Promise<unknown>> = {
  '/api/defi/sky/overall': () => getSSRData(),
  '/api/defi/pendle/assets': params => getPendleAssets({
    symbols: (params.get('symbols') || '').split(','),
    chainIds: (params.get('chainIds') || '').split(',').map(Number),
  }),
}

async function serverFetchJson<T>(url: string, init?: FetchJsonInit): Promise<T> {
  if (!url.startsWith('/')) {
    return fetchJson<T>(url, init)
  }
  const [path, query = ''] = url.split('?')
  const route = internalRoutes[path]
  if (!route) {
    throw new AdapterError('unexpected', `No server mapping for internal route ${path} (add it to context/server.ts)`)
  }
  try {
    return await route(new URLSearchParams(query)) as T
  } catch (error) {
    throw toAdapterError(error, path)
  }
}

const PUBLIC_RPC_TIMEOUT_MS = 8_000

const chainsWithoutRpcEnv = new Set<number>()
const clients = new Map<number, PublicClient>()

/** Read-only viem client for a chain, on the server-only RPC URL (public RPCs, tried in turn, if there is none). */
export function getServerClient(chainId: number): PublicClient {
  const cached = clients.get(chainId)
  if (cached) return cached
  const chain = mallowConfig.enabledChains.find(c => c.id === chainId)
  if (!chain) {
    throw new AdapterError('unexpected', `Chain ${chainId} is not enabled in mallow.config`)
  }
  const rpcUrls = getRpcUrls(chainId)
  const isDedicated = getDedicatedRpcUrl(chainId) !== undefined
  if (!isDedicated) chainsWithoutRpcEnv.add(chainId)
  const client = createPublicClient({
    chain,
    // Public RPCs are often slow or rate limited: give up on one quickly and try the next.
    transport: isDedicated
      ? http(rpcUrls[0], { timeout: 30_000, retryCount: 1 })
      : fallback(rpcUrls.map(url => http(url, { timeout: PUBLIC_RPC_TIMEOUT_MS, retryCount: 0 })), { retryCount: 1 }),
    batch: { multicall: true },
  }) as PublicClient
  clients.set(chainId, client)
  return client
}

export function createServerContext(): BaseAdapterContext {
  return {
    chainIds: mallowConfig.enabledChains.map(c => c.id),
    getClient: getServerClient,
    fetchJson: serverFetchJson,
  }
}

export function getChainsWithoutRpcEnv(): number[] {
  return [...chainsWithoutRpcEnv]
}
