import { useCallback, useMemo } from 'react'
import { Address } from 'viem'
import { some, uniq } from 'lodash'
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
import { useSpikoBalances } from './useSpikoBalances'
import { useSuperstateBalances } from './useSuperstateBalances'
import { useEtherfiLiquidBalances } from './useEtherfiLiquidBalances'

export function useOnChainBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data: spotBalances, isLoading: isLoadingSpot, refetch: refetchSpotBalances, failedSources: failedSpot } = useSpotBalances(accountAddresses)
  const { data: aaveBalances, isLoading: isLoadingAave, refetch: refetchAaveBalances, failedSources: failedAave } = useAaveBalances(accountAddresses)
  const { data: aaveStakingBalances, isLoading: isLoadingAaveStaking, refetch: refetchAaveStakingBalances, failedSources: failedAaveStaking } = useAaveStakingBalances(accountAddresses)
  const { data: morphoBalances, isLoading: isLoadingMorpho, refetch: refetchMorphoBalances, failedSources: failedMorpho } = useMorphoOnChainBalances(accountAddresses)
  const { data: beefyBalances, isLoading: isLoadingBeefy, refetch: refetchBeefyBalances, failedSources: failedBeefy } = useBeefyBalances(accountAddresses)
  const { data: sexyDaiBalances, isLoading: isLoadingSexyDai, refetch: refetchSexyDaiBalances, failedSources: failedSexyDai } = useSexyDaiBalances(accountAddresses)
  const { data: ssrBalances, isLoading: isLoadingSSR, refetch: refetchSSRBalances, failedSources: failedSSR } = useSSRBalances(accountAddresses)
  const { data: pendleBalances, isLoading: isLoadingPendle, refetch: refetchPendleBalances, failedSources: failedPendle } = usePendleBalances(accountAddresses)
  const { data: sparkSavingsBalances, isLoading: isLoadingSparkSavings, refetch: refetchSparkSavingsBalances, failedSources: failedSparkSavings } = useSparkSavingsBalances(accountAddresses)
  const { data: sparkLendBalances, isLoading: isLoadingSparkLend, refetch: refetchSparkLendBalances, failedSources: failedSparkLend } = useSparkLendBalances(accountAddresses)
  const { data: fluidBalances, isLoading: isLoadingFluid, refetch: refetchFluidBalances, failedSources: failedFluid } = useFluidBalances(accountAddresses)
  const { data: metaMaskMoneyBalances, isLoading: isLoadingMetaMaskMoney, refetch: refetchMetaMaskMoneyBalances, failedSources: failedMetaMaskMoney } = useMetaMaskMoneyBalances(accountAddresses)
  const { data: aaveAppBalances, isLoading: isLoadingAaveApp, refetch: refetchAaveAppBalances, failedSources: failedAaveApp } = useAaveAppBalances(accountAddresses)
  const { data: spikoBalances, isLoading: isLoadingSpiko, refetch: refetchSpikoBalances, failedSources: failedSpiko } = useSpikoBalances(accountAddresses)
  const { data: superstateBalances, isLoading: isLoadingSuperstate, refetch: refetchSuperstateBalances, failedSources: failedSuperstate } = useSuperstateBalances(accountAddresses)
  const { data: etherfiLiquidBalances, isLoading: isLoadingEtherfiLiquid, refetch: refetchEtherfiLiquidBalances, failedSources: failedEtherfiLiquid } = useEtherfiLiquidBalances(accountAddresses)

  // With no address there is nothing on chain to miss.
  const failedSources = accountAddresses.length === 0 ? [] : uniq([
    failedSpot, failedAave, failedAaveStaking, failedMorpho, failedBeefy, failedSexyDai, failedSSR, failedPendle,
    failedSparkSavings, failedSparkLend, failedFluid, failedMetaMaskMoney, failedAaveApp, failedSpiko, failedSuperstate,
    failedEtherfiLiquid,
  ].flatMap(names => names ?? []))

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
        isLoadingSpiko,
        isLoadingSuperstate,
        isLoadingEtherfiLiquid,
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
      isLoadingSpiko,
      isLoadingSuperstate,
      isLoadingEtherfiLiquid,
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
    ...(spikoBalances || []),
    ...(superstateBalances || []),
    ...(etherfiLiquidBalances || []),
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
    spikoBalances,
    superstateBalances,
    etherfiLiquidBalances,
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
    refetchSpikoBalances?.()
    refetchSuperstateBalances?.()
    refetchEtherfiLiquidBalances?.()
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
    refetchSpikoBalances,
    refetchSuperstateBalances,
    refetchEtherfiLiquidBalances,
  ])

  const filteredBalances = useMemo<YieldPositionOnChain[]>(() => {
    return allBalances.flat().filter(b => b.balance > 0)
  }, [allBalances])

  return { data: filteredBalances, isLoading, refetch: refetchAll, failedSources }
}
