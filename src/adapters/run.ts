import { isEvmOpportunity } from '@/lib/solana'
import { AdapterError, toAdapterError } from './errors'
import type { AdapterId, AdapterResult, AnyOpportunity, BaseAdapterContext, Opportunity, ProtocolAdapter } from './types'

/**
 * Run one adapter: resolve its dependencies with `getDep`, then call fetchOpportunities.
 * A dependency that fails is left out of ctx.deps (the adapter applies its fallback).
 * Any error is rethrown as a classified AdapterError.
 */
export async function runAdapter(
  adapter: ProtocolAdapter,
  base: BaseAdapterContext,
  getDep: (id: AdapterId) => Promise<AnyOpportunity[]>
): Promise<AdapterResult> {
  let transientDep: AdapterId | undefined
  const deps: Partial<Record<AdapterId, Opportunity[]>> = {}
  await Promise.all((adapter.dependsOn ?? []).map(async depId => {
    try {
      deps[depId] = (await getDep(depId)).filter(isEvmOpportunity)
    } catch (error) {
      console.warn(`Adapter ${adapter.id}: dependency ${depId} failed, using fallback`, error)
      if (toAdapterError(error).kind === 'transient') transientDep = depId
    }
  }))
  try {
    return await adapter.fetchOpportunities({ ...base, deps })
  } catch (error) {
    const adapterError = toAdapterError(error, adapter.sources[0])
    // No fallback for a dependency that was only unreachable: not this adapter's fault.
    if (transientDep && adapterError.kind === 'unexpected') {
      throw new AdapterError('transient', `${adapterError.message} (${transientDep} unreachable)`, { source: adapterError.source, cause: error })
    }
    throw adapterError
  }
}

/** Run `fn` per chain; failures become partialFailures instead of failing the whole adapter. */
export async function perChain<T>(
  chainIds: number[],
  fn: (chainId: number) => Promise<T[]>
): Promise<{ items: T[]; partialFailures: AdapterResult['partialFailures'] }> {
  const results = await Promise.allSettled(chainIds.map(fn))
  const items: T[] = []
  const partialFailures: AdapterResult['partialFailures'] = []
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      items.push(...r.value)
    } else {
      partialFailures.push({ chainId: chainIds[i], error: toAdapterError(r.reason) })
    }
  })
  if (items.length === 0 && partialFailures.length > 0 && partialFailures.length === chainIds.length) {
    // Every chain failed: that's a source failure, not a partial one.
    throw partialFailures[0].error
  }
  return { items, partialFailures }
}
