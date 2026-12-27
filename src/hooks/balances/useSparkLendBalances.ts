import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useSparkLendOpportunities from '../useSparkLendOpportunities';

export function useSparkLendBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useSparkLendOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
