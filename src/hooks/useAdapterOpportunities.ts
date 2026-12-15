import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import createOpportunity from '@/lib/createOpportunity'
import { baseToShares } from '@/lib/lpUtils'
import { forceQuery } from '@/lib/forceRefresh'
import { AdapterError, kindFromHttpStatus } from '@/adapters/errors'
import { parseAdapterError, parseAdapterResult } from '@/adapters/serialize'
import type { AdapterId, AdapterResult } from '@/adapters/types'

const CLIENT_STALE_TIME = 30_000

/** Adapters run on the server (src/pages/api/adapters/[id].ts): the browser only fetches the result. */
async function fetchAdapterResult(id: AdapterId): Promise<AdapterResult> {
  const url = `/api/adapters/${id}`
  let res: Response
  try {
    res = await fetch(`${url}${forceQuery()}`)
  } catch (error) {
    throw new AdapterError('transient', `GET ${url}: ${(error as Error).message}`, { source: url, cause: error })
  }
  const text = await res.text()
  if (!res.ok) {
    throw parseAdapterError(text) ?? new AdapterError(kindFromHttpStatus(res.status), `GET ${url}: HTTP ${res.status}`, { source: url })
  }
  try {
    return parseAdapterResult(text)
  } catch (error) {
    throw new AdapterError('schema_changed', `GET ${url}: unexpected response`, { source: url, cause: error })
  }
}

function adapterQueryOptions(id: AdapterId) {
  return {
    queryKey: ['adapter', id],
    queryFn: () => fetchAdapterResult(id),
    // Short on purpose: the server caches for up to 10 min, a long client staleTime would stack on it.
    staleTime: CLIENT_STALE_TIME,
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
  const { data, isLoading, error } = useQuery({ ...adapterQueryOptions(id), enabled })

  return useMemo<AdapterOpportunities>(() => {
    if (error) {
      console.error(`Adapter ${id} failed`, error)
      return { data: [], isLoading: false, error }
    }
    if (!data) {
      return { data: [], isLoading }
    }
    data.partialFailures.forEach(({ chainId, error }) => console.warn(`Adapter ${id}: chain ${chainId} failed`, error))
    const opportunities: YieldOpportunityOnChain[] = data.opportunities.map(({ lpSharePrice, ...opportunity }) => createOpportunity({
      ...opportunity,
      // Functions can't cross the wire: rebuilt here for the swap.
      convertPrincipalToLP: lpSharePrice === undefined
        ? undefined
        : (principal: bigint) => baseToShares(principal, lpSharePrice),
    }))
    return { data: opportunities, isLoading: false }
  }, [id, data, isLoading, error])
}
