import { Address } from 'viem';
import { usePendleOpportunities } from '../usePendleOpportunities';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';

export function usePendleBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: pendleOpportunities, isLoading: isLoadingOpportunities, failedSources } = usePendleOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities: pendleOpportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
