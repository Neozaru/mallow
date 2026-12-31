import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Address } from 'viem';
import { apiRequest } from '@/lib/apiClient';
import { addSuppliedPositions } from '@/lib/addSuppliedPositions';
import type { PositionEntry } from '@/pages/api/positions/[id]';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useEtherfiLiquidOpportunities from '../useEtherfiLiquidOpportunities';

/**
 * ether.fi Liquid: the vault tokens at each address, plus those an ether.fi Cash account has supplied in ether.fi's
 * market (POST /api/positions/etherfi-liquid).
 */
export function useEtherfiLiquidBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useEtherfiLiquidOpportunities()
  const { data: held, isLoading: isLoadingHeld, refetch: refetchHeld, failedSources: heldFailedSources } = useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
  const { data: supplied, isLoading: isLoadingSupplied, error, refetch: refetchSupplied } = useQuery({
    // Under 'balances' so the Refresh button refetches it too (lib/forceRefresh).
    queryKey: ['balances', 'positions', 'etherfi-liquid', accountAddresses],
    queryFn: () => apiRequest<{ positions: PositionEntry[]; fetchedAt: number }>('/api/positions/etherfi-liquid', {
      accounts: accountAddresses,
    }),
    enabled: !!accountAddresses?.length,
  })

  const refetch = useCallback(() => {
    refetchHeld?.()
    refetchSupplied()
  }, [refetchHeld, refetchSupplied])

  return useMemo(() => {
    // Both reads first: one alone would show a part of a position.
    if (isLoadingHeld || isLoadingSupplied) {
      return { data: [], isLoading: true }
    }
    if (error) {
      console.error('ether.fi Cash positions failed', error)
    }
    const data = addSuppliedPositions(held || [], error ? undefined : supplied?.positions ?? [], opportunities)
    const allFailedSources = [...(heldFailedSources || []), ...(error ? ['ether.fi Liquid'] : [])]
    return { data, isLoading: false, error, refetch, failedSources: allFailedSources }
  }, [held, supplied, error, isLoadingHeld, isLoadingSupplied, opportunities, heldFailedSources, refetch])
}
