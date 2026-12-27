import { useMemo } from 'react'
import { useAdapterOpportunities } from './useAdapterOpportunities'

type SSRData = {
  apy: number;
  sUSDSPriceUsd: number;
}

/** Sky Savings Rate, from the sky-ssr adapter. `data` is undefined if the source failed. */
export function useSSRData(): LoadableData<SSRData> {
  const { data, isLoading, error, failedSources } = useAdapterOpportunities('sky-ssr')
  return useMemo(() => {
    const first = data?.[0]
    return {
      isLoading,
      error,
      failedSources,
      data: first ? { apy: first.apy, sUSDSPriceUsd: first.rateToPrincipal ?? 1 } : undefined,
    }
  }, [data, isLoading, error, failedSources])
}
