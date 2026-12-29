import { LRUCache } from 'lru-cache'
import { isDatabaseConfigured } from '@/lib/server/db'
import { ADAPTER_CACHE_MAX_ENTRIES, ADAPTER_CACHE_TTL_MS, SHORT_CACHE_TTL_MS } from '@/lib/server/limits'
import { getAdapter } from './registry'
import { getSavedResult } from './savedRun'
import { runFromSource } from './sourceRun'
import type { StaleInfo } from './serialize'
import type { AdapterId, AdapterResult } from './types'

export type CachedAdapterResult = { result: AdapterResult; fetchedAt: number; stale?: StaleInfo }

const cache = new LRUCache<AdapterId, CachedAdapterResult>({
  max: ADAPTER_CACHE_MAX_ENTRIES,
  ttl: ADAPTER_CACHE_TTL_MS,
  ttlResolution: 0, // read the clock on every access: exact expiry, and no timer
  // fetch() shares one in-flight promise between concurrent calls; a rejection is never stored.
  fetchMethod: async (id, _stale, { options }) => {
    const adapter = getAdapter(id)
    const { result, dependencyFailed } = await runFromSource(
      id,
      async depId => (await runAdapterOnServer(depId)).result.opportunities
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
 * Run one adapter on the server, dependencies included. Identical concurrent runs share one promise; `force` refetches
 * and stores the fresh result.
 * - With a database (ADR 0022): the last good result, from memory or the database, refreshed in the background
 *   (see savedRun.ts). The source is read only if nothing is saved, or with `force`.
 * - Without one: cached in memory for a few minutes (see `fetchMethod`); failures are never cached.
 */
export async function runAdapterOnServer(id: AdapterId, { force = false }: { force?: boolean } = {}): Promise<CachedAdapterResult> {
  if (isDatabaseConfigured()) return getSavedResult(id, { force })
  const cached = await cache.fetch(id, { forceRefresh: force })
  if (!cached) throw new Error(`Adapter ${id}: no result`)
  return cached
}
