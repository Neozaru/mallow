import { createServerContext } from './context/server'
import { getAdapter } from './registry'
import { runAdapter } from './run'
import type { AdapterId, AdapterResult } from './types'

const inFlight = new Map<AdapterId, Promise<AdapterResult>>()

/**
 * Run one adapter on the server, dependencies included. Identical concurrent runs share one
 * promise (dedupe only: nothing is kept once it settles, so there is no cache).
 */
export function runAdapterOnServer(id: AdapterId): Promise<AdapterResult> {
  const running = inFlight.get(id)
  if (running) return running
  const promise = runAdapter(
    getAdapter(id),
    createServerContext(),
    depId => runAdapterOnServer(depId).then(r => r.opportunities)
  ).finally(() => inFlight.delete(id))
  inFlight.set(id, promise)
  return promise
}
