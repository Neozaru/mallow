import { useMemo } from 'react';
import { useBeefyData } from '../useBeefyData';
import { useTokenBalances } from './useTokenBalances';
import { Address, formatUnits } from 'viem';
import useBeefyOpportunities from '../useBeefyOpportunities';
import { find } from 'lodash';
import { sharesToBase } from '@/lib/lpUtils';

const initialTokenConfig = []
export function useBeefyBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { vaults, boosts, isError: isBeefyApiError } = useBeefyData()
  const { data: opportunities, isLoading: isLoadingOpportunities, failedSources } = useBeefyOpportunities()

  const beefyTokenConfigs = useMemo(() => {
    if (!opportunities) {
      return initialTokenConfig
    }
    return opportunities.map(({ chainId, poolTokenAddress }) => ({ chainId, address: poolTokenAddress }))
  }, [opportunities])

  const { data: balancesOpportunities, isLoading: isLoadingBalances, refetch, failedSources: balancesFailedSources } = useTokenBalances(accountAddresses, beefyTokenConfigs)

  return useMemo(() => {
    // Without the vaults, shares can't be converted: no Beefy position can be shown.
    if (isBeefyApiError) {
      return { data: [], isLoading: false, refetch, failedSources: ['Beefy'] }
    }
    if (isLoadingOpportunities || isLoadingBalances || !balancesOpportunities || !vaults || !boosts) {
      return { balances: [], isLoading: true }
    }

    const balances = balancesOpportunities.map(bal => {
      const opportunity: YieldOpportunityOnChain = find(opportunities, { chainId: bal.chainId, poolTokenAddress: bal.tokenAddress })!
      const { balance: sharesBalance, accountAddress } = bal
      const { id } = opportunity
      const isBoost = id.startsWith('moo_')

      const vaultId = isBoost ? find(boosts, { id })?.poolId : id

      // Calculate USD value of owned vault shares
      const correspondingVault = find(vaults, { id: vaultId })!
      const { pricePerFullShare } = correspondingVault
      const balance = sharesToBase(sharesBalance, pricePerFullShare)
      // `balance` is in want base units, which poolTokenDecimals describes (see the Beefy adapter).
      const formattedBalance = formatUnits(balance, opportunity.poolTokenDecimals!)
      return {
        accountAddress,
        balance,
        balanceUnderlying: parseFloat(formattedBalance),
        formattedBalance,
        ...opportunity
      }
    })
    return { data: balances, isLoading: false, refetch, failedSources: [...failedSources, ...(balancesFailedSources || [])] }
  }, [vaults, boosts, opportunities, balancesOpportunities, refetch, isBeefyApiError, isLoadingOpportunities, isLoadingBalances, failedSources, balancesFailedSources])
}
