import { LRUCache } from 'lru-cache'
import { ADAPTER_CACHE_MAX_ENTRIES, ADAPTER_CACHE_TTL_MS, SHORT_CACHE_TTL_MS } from '@/lib/server/limits'
import { createServerContext } from './context/server'
import { getAdapter } from './registry'
import { runAdapter } from './run'
import type { AdapterId, AdapterResult } from './types'

export type CachedAdapterResult = { result: AdapterResult; fetchedAt: number }

const cache = new LRUCache<AdapterId, CachedAdapterResult>({
  max: ADAPTER_CACHE_MAX_ENTRIES,
  ttl: ADAPTER_CACHE_TTL_MS,
  ttlResolution: 0, // read the clock on every access: exact expiry, and no timer
  // fetch() shares one in-flight promise between concurrent calls; a rejection is never stored.
  fetchMethod: async (id, _stale, { options }) => {
    const adapter = getAdapter(id)
    let dependencyFailed = false
    const result = await runAdapter(
      adapter,
      createServerContext(),
      async depId => {
        try {
          return (await runAdapterOnServer(depId)).result.opportunities
        } catch (error) {
          dependencyFailed = true
          throw error
        }
      }
    )
    // The adapter's own staleTimeMs wins only if shorter than the default.
    const ttl = Math.min(adapter.staleTimeMs ?? ADAPTER_CACHE_TTL_MS, ADAPTER_CACHE_TTL_MS)
    // Degraded results (a chain failed, or a fallback replaced a dependency) are retried soon.
    options.ttl = result.partialFailures.length > 0 || dependencyFailed ? Math.min(ttl, SHORT_CACHE_TTL_MS) : ttl
    return { result, fetchedAt: Date.now() }
  },
})

/** For tests. */
export function clearAdapterCache() {
  cache.clear()
}
export function adapterCacheSize() {
  return cache.size
}

/**
 * Run one adapter on the server, dependencies included. Results are cached in memory (see
 * `fetchMethod`); identical concurrent runs share one promise; failures are never cached.
 * `force` refetches and stores the fresh result.
 */
export async function runAdapterOnServer(id: AdapterId, { force = false }: { force?: boolean } = {}): Promise<CachedAdapterResult> {
  const cached = await cache.fetch(id, { forceRefresh: force })
  if (!cached) throw new Error(`Adapter ${id}: no result`)
  return cached
}
