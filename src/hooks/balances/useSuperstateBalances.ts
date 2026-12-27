import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useSuperstateOpportunities from '../useSuperstateOpportunities';

export function useSuperstateBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useSuperstateOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
