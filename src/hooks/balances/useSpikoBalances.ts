import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useSpikoOpportunities from '../useSpikoOpportunities';

export function useSpikoBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useSpikoOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
