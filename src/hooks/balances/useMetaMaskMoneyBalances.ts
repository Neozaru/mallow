import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useMetaMaskMoneyOpportunities from '../useMetaMaskMoneyOpportunities';

export function useMetaMaskMoneyBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities } = useMetaMaskMoneyOpportunities()
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities,
    enabled: !isLoadingOpportunities
  })
}
