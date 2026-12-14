import { useMemo } from 'react'
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import createOpportunity from '@/lib/createOpportunity'
import { getAdapter } from '@/adapters/registry'
import { runAdapter } from '@/adapters/run'
import { getBrowserContext } from '@/adapters/context/browser'
import type { AdapterId, AdapterResult } from '@/adapters/types'

const DEFAULT_STALE_TIME = 60_000

function adapterQueryOptions(id: AdapterId, queryClient: QueryClient) {
  const adapter = getAdapter(id)
  return {
    queryKey: ['adapter', id],
    queryFn: (): Promise<AdapterResult> => runAdapter(
      adapter,
      getBrowserContext(),
      depId => queryClient.fetchQuery(adapterQueryOptions(depId, queryClient)).then(r => r.opportunities)
    ),
    staleTime: adapter.staleTimeMs ?? DEFAULT_STALE_TIME,
    refetchOnWindowFocus: false,
  }
}

export type AdapterOpportunities = {
  data: YieldOpportunityOnChain[];
  isLoading: boolean;
  error?: unknown;
}

/**
 * Opportunities of one adapter, with risk applied. A failing adapter returns
 * `{ data: [], isLoading: false, error }` so it never blocks the page.
 */
export function useAdapterOpportunities(
  id: AdapterId,
  { enabled = true }: { enabled?: boolean } = {}
): AdapterOpportunities {
  const queryClient = useQueryClient()
  const { data, isLoading, error } = useQuery({ ...adapterQueryOptions(id, queryClient), enabled })

  return useMemo<AdapterOpportunities>(() => {
    if (error) {
      console.error(`Adapter ${id} failed`, error)
      return { data: [], isLoading: false, error }
    }
    if (!data) {
      return { data: [], isLoading }
    }
    data.partialFailures.forEach(({ chainId, error }) => console.warn(`Adapter ${id}: chain ${chainId} failed`, error))
    const opportunities: YieldOpportunityOnChain[] = data.opportunities.map(o => createOpportunity(o))
    return { data: opportunities, isLoading: false }
  }, [id, data, isLoading, error])
}
