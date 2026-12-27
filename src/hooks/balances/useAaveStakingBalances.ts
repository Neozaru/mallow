import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import { useAaveStakingOpportunities } from '../useAaveStakingOpportunities';

export function useAaveStakingBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: aaveStakingOpportunities, isLoading: isLoadingOpportunities, failedSources } = useAaveStakingOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities: aaveStakingOpportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
