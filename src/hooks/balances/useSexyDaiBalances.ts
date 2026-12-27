import { useMemo } from 'react';
import { Address, formatUnits } from 'viem';
import { useQuery } from '@tanstack/react-query';
import { useTokenBalances } from './useTokenBalances';

import useSexyDaiOpportunities from '../useSexyDaiOpportunities';
import { find } from 'lodash';
import { apiRequest } from '@/lib/apiClient';

export function useSexyDaiBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: sexyDaiOpportunities, isLoading: isLoadingSexyDaiOpportunities, failedSources } = useSexyDaiOpportunities()

  const sexyDaiTokenConfig = useMemo(() => {
    if (isLoadingSexyDaiOpportunities) {
      return []
    }
    return sexyDaiOpportunities?.map(({ poolTokenAddress, chainId }) =>
      ({ address: poolTokenAddress, chainId })
    ) || []
  }, [sexyDaiOpportunities, isLoadingSexyDaiOpportunities])

  const { data: sexyDaiShareBalances, isLoading: isLoadingBalances, refetch, failedSources: balancesFailedSources } = useTokenBalances(accountAddresses, sexyDaiTokenConfig)

  const assetConvertItems = useMemo(() => {
    if (isLoadingBalances) {
      return []
    }
    return sexyDaiShareBalances?.map(balanceData => ({
      address: balanceData.tokenAddress,
      shares: balanceData.balance.toString(),
    })) || []
  }, [sexyDaiShareBalances, isLoadingBalances])

  // convertToAssets is read by the server (POST /api/sexydai-assets, Gnosis): the browser has no RPC access.
  const { data: assetBalanceResponse, isLoading: isLoadingReadContracts, isError: isReadContractsError } = useQuery({
    queryKey: ['sexydai-assets', assetConvertItems],
    queryFn: () => apiRequest<{ assets: ({ status: 'success'; assets: string } | { status: 'failure' })[] }>(
      '/api/sexydai-assets',
      { items: assetConvertItems }
    ),
    enabled: assetConvertItems.length > 0,
  })
  const assetBalanceData = assetBalanceResponse?.assets

  return useMemo(() => {
    // No `assetBalanceData` is not "loading": nothing to convert, or a source failed.
    if (isLoadingSexyDaiOpportunities || isLoadingBalances || isLoadingReadContracts || !sexyDaiShareBalances) {
      return { isLoading: true, data: [] }
    }
    const hasConversionFailure = isReadContractsError || !!assetBalanceData?.some(({ status }) => status !== 'success')
    const balances = sexyDaiShareBalances.flatMap((shareBalanceData, i) => {
      const { accountAddress, balance } = shareBalanceData
      const formattedBalance = formatUnits(balance, 18)
      const assetBalance = assetBalanceData?.[i]
      if (assetBalance?.status !== 'success') {
        console.error('Sexy DAI error: Undefined result', { i, assetBalanceData })
        return []
      }
      const balanceUnderlying = parseFloat(formatUnits(BigInt(assetBalance.assets), 18))
      const opportunity = find(sexyDaiOpportunities, { poolTokenAddress: shareBalanceData.tokenAddress })
      if (!opportunity) {
        throw new Error('Cant find back sexyDAI oppportunity')
      }
      return [{
        ...opportunity,
        accountAddress,
        balance,
        balanceUnderlying,
        formattedBalance,
      }]
    })
    const allFailedSources = [...failedSources, ...(balancesFailedSources || []), ...(hasConversionFailure ? ['sDAI'] : [])]
    return { data: balances, isLoading: false, refetch, failedSources: allFailedSources }
  }, [assetBalanceData, sexyDaiShareBalances, isLoadingReadContracts, isReadContractsError, isLoadingBalances, isLoadingSexyDaiOpportunities, sexyDaiOpportunities, refetch, failedSources, balancesFailedSources])
}
