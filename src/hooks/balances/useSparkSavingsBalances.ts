import { useMemo } from 'react';
import { Address } from 'viem';
import { useBalancesFromOpportunities } from './useBalancesFromOpportunities';
import useSparkSavingsOpportunities from '../useSparkSavingsOpportunities';

// sUSDS on Base is already a position of useSSRBalances: don't count it twice.
const HELD_ELSEWHERE = ['spark-susds-8453']

export function useSparkSavingsBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useSparkSavingsOpportunities()
  const heldOpportunities = useMemo(
    () => opportunities.filter(({ id }) => !HELD_ELSEWHERE.includes(id)),
    [opportunities]
  )
  return useBalancesFromOpportunities({
    accountAddresses,
    opportunities: heldOpportunities,
    opportunitiesFailedSources: failedSources,
    enabled: !isLoadingOpportunities
  })
}
