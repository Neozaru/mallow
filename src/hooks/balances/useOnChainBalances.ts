import { useCallback, useMemo } from 'react'
import { Address } from 'viem'
import { some } from 'lodash'
import { useAaveBalances } from './useAaveBalances'
import { useBeefyBalances } from './useBeefyBalances'
import { useSexyDaiBalances } from './useSexyDaiBalances'
import { useSpotBalances } from './useSpotBalances'
import { useSSRBalances } from './useSSRBalances'
import { usePendleBalances } from './usePendleBalances'
import { useMorphoOnChainBalances } from './useMorphoOnChainBalances'
import { useAaveStakingBalances } from './useAaveStakingBalances'
import { useSparkSavingsBalances } from './useSparkSavingsBalances'
import { useSparkLendBalances } from './useSparkLendBalances'
import { useFluidBalances } from './useFluidBalances'
import { useMetaMaskMoneyBalances } from './useMetaMaskMoneyBalances'
import { useAaveAppBalances } from './useAaveAppBalances'

export function useOnChainBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: spotBalances, isLoading: isLoadingSpot, refetch: refetchSpotBalances } = useSpotBalances(accountAddresses)
  const { data: aaveBalances, isLoading: isLoadingAave, refetch: refetchAaveBalances } = useAaveBalances(accountAddresses)
  const { data: aaveStakingBalances, isLoading: isLoadingAaveStaking, refetch: refetchAaveStakingBalances } = useAaveStakingBalances(accountAddresses)
  const { data: morphoBalances, isLoading: isLoadingMorpho, refetch: refetchMorphoBalances } = useMorphoOnChainBalances(accountAddresses)
  const { data: beefyBalances, isLoading: isLoadingBeefy, refetch: refetchBeefyBalances } = useBeefyBalances(accountAddresses)
  const { data: sexyDaiBalances, isLoading: isLoadingSexyDai, refetch: refetchSexyDaiBalances } = useSexyDaiBalances(accountAddresses)
  const { data: ssrBalances, isLoading: isLoadingSSR, refetch: refetchSSRBalances } = useSSRBalances(accountAddresses)
  const { data: pendleBalances, isLoading: isLoadingPendle, refetch: refetchPendleBalances } = usePendleBalances(accountAddresses)
  const { data: sparkSavingsBalances, isLoading: isLoadingSparkSavings, refetch: refetchSparkSavingsBalances } = useSparkSavingsBalances(accountAddresses)
  const { data: sparkLendBalances, isLoading: isLoadingSparkLend, refetch: refetchSparkLendBalances } = useSparkLendBalances(accountAddresses)
  const { data: fluidBalances, isLoading: isLoadingFluid, refetch: refetchFluidBalances } = useFluidBalances(accountAddresses)
  const { data: metaMaskMoneyBalances, isLoading: isLoadingMetaMaskMoney, refetch: refetchMetaMaskMoneyBalances } = useMetaMaskMoneyBalances(accountAddresses)
  const { data: aaveAppBalances, isLoading: isLoadingAaveApp, refetch: refetchAaveAppBalances } = useAaveAppBalances(accountAddresses)
  const isLoading = useMemo(
    () => {
      return some([
        isLoadingSpot, 
        isLoadingAave, 
        isLoadingAaveStaking, 
        isLoadingMorpho, 
        isLoadingBeefy, 
        isLoadingSexyDai,
        isLoadingSSR,
        isLoadingPendle,
        isLoadingSparkSavings,
        isLoadingSparkLend,
        isLoadingFluid,
        isLoadingMetaMaskMoney,
        isLoadingAaveApp,
      ])
    },
    [
      isLoadingSpot,
      isLoadingAave,
      isLoadingAaveStaking,
      isLoadingMorpho,
      isLoadingBeefy,
      isLoadingSexyDai,
      isLoadingSSR,
      isLoadingPendle,
      isLoadingSparkSavings,
      isLoadingSparkLend,
      isLoadingFluid,
      isLoadingMetaMaskMoney,
      isLoadingAaveApp,
    ]
  )

  const allBalances = useMemo(() => [
    ...(spotBalances || []),
    ...(aaveBalances || []),
    ...(aaveStakingBalances || []),
    ...(morphoBalances || []),
    ...(beefyBalances || []),
    ...(sexyDaiBalances || []),
    ...(ssrBalances || []),
    ...(pendleBalances || []),
    ...(sparkSavingsBalances || []),
    ...(sparkLendBalances || []),
    ...(fluidBalances || []),
    ...(metaMaskMoneyBalances || []),
    ...(aaveAppBalances || []),
  ], [
    spotBalances,
    aaveBalances,
    aaveStakingBalances,
    morphoBalances,
    beefyBalances,
    sexyDaiBalances,
    ssrBalances,
    pendleBalances,
    sparkSavingsBalances,
    sparkLendBalances,
    fluidBalances,
    metaMaskMoneyBalances,
    aaveAppBalances,
  ])

  const refetchAll = useCallback(() => {
    refetchSpotBalances?.()
    refetchAaveBalances?.()
    refetchAaveStakingBalances?.()
    refetchMorphoBalances?.()
    refetchBeefyBalances?.()
    refetchSexyDaiBalances?.()
    refetchSSRBalances?.()
    refetchPendleBalances?.()
    refetchSparkSavingsBalances?.()
    refetchSparkLendBalances?.()
    refetchFluidBalances?.()
    refetchMetaMaskMoneyBalances?.()
    refetchAaveAppBalances?.()
  }, [
    refetchSpotBalances,
    refetchAaveBalances,
    refetchAaveStakingBalances,
    refetchMorphoBalances,
    refetchBeefyBalances,
    refetchSexyDaiBalances,
    refetchSSRBalances,
    refetchPendleBalances,
    refetchSparkSavingsBalances,
    refetchSparkLendBalances,
    refetchFluidBalances,
    refetchMetaMaskMoneyBalances,
    refetchAaveAppBalances,
  ])

  const filteredBalances = useMemo<YieldPositionOnChain[]>(() => {
    return allBalances.flat().filter(b => b.balance > 0)
  }, [allBalances])

  return { data: filteredBalances, isLoading, refetch: refetchAll }
}
