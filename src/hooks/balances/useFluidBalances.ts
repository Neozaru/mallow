import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useFluidOpportunities from '../useFluidOpportunities';

export function useFluidBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities } = useFluidOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    enabled: !isLoadingOpportunities
  })
}
