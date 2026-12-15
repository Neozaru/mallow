import { ADAPTER_CACHE_MAX_ENTRIES, ADAPTER_CACHE_TTL_MS } from '@/lib/server/limits'
import { createServerContext } from './context/server'
import { getAdapter } from './registry'
import { runAdapter } from './run'
import type { AdapterId, AdapterResult } from './types'

const inFlight = new Map<AdapterId, Promise<AdapterResult>>()
const cache = new Map<AdapterId, { result: AdapterResult; expiresAt: number }>()

/** For tests. */
export function clearAdapterCache() {
  cache.clear()
  inFlight.clear()
}
export function adapterCacheSize() {
  return cache.size
}

/**
 * Run one adapter on the server, dependencies included. Identical concurrent runs share one
 * promise, and a successful result is kept in memory for the adapter's `staleTimeMs` (default
 * ADAPTER_CACHE_TTL_MS). Failures are never cached.
 */
export function runAdapterOnServer(id: AdapterId): Promise<AdapterResult> {
  const cached = cache.get(id)
  if (cached) {
    if (cached.expiresAt > Date.now()) return Promise.resolve(cached.result)
    cache.delete(id)
  }
  const running = inFlight.get(id)
  if (running) return running
  const adapter = getAdapter(id)
  const ttl = adapter.staleTimeMs ?? ADAPTER_CACHE_TTL_MS
  const promise = runAdapter(
    adapter,
    createServerContext(),
    depId => runAdapterOnServer(depId).then(r => r.opportunities)
  ).then(result => {
    if (ttl > 0) {
      cache.delete(id)
      while (cache.size >= ADAPTER_CACHE_MAX_ENTRIES) {
        cache.delete(cache.keys().next().value as AdapterId)
      }
      cache.set(id, { result, expiresAt: Date.now() + ttl })
    }
    return result
  }).finally(() => inFlight.delete(id))
  inFlight.set(id, promise)
  return promise
}
