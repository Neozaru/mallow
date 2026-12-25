import { useMemo } from 'react'
import { some } from 'lodash'
import { useAaveOpportunities } from './useAaveOpportunities'
import useBeefyOpportunities from './useBeefyOpportunities'
import useSexyDaiOpportunities from './useSexyDaiOpportunities'
import useMorphoOpportunities from './useMorphoOpportunities'
import { usePendleOpportunities } from './usePendleOpportunities'
import { useAaveStakingOpportunities } from './useAaveStakingOpportunities'
import useSparkSavingsOpportunities from './useSparkSavingsOpportunities'
import useSparkLendOpportunities from './useSparkLendOpportunities'

export function useOpportunities() {
  const { data: aaveOpportunities, isLoading: isLoadingAave } = useAaveOpportunities()
  const { data: aaveStakingOpportunities, isLoading: isLoadingAaveStaking } = useAaveStakingOpportunities()
  const { data: beefyOpportunities, isLoading: isLoadingBeefy } = useBeefyOpportunities()
  const { data: sexyDaiOpportunities, isLoading: isLoadingSexyDai } = useSexyDaiOpportunities()
  const { data: morphoOpportunities, isLoading: isLoadingMorpho } = useMorphoOpportunities()
  const { data: pendleOpportunities, isLoading: isLoadingPendle } = usePendleOpportunities()
  const { data: sparkSavingsOpportunities, isLoading: isLoadingSparkSavings } = useSparkSavingsOpportunities()
  const { data: sparkLendOpportunities, isLoading: isLoadingSparkLend } = useSparkLendOpportunities()

  const isLoading = useMemo(
    () => {
      return some([
        isLoadingAave, 
        isLoadingAaveStaking, 
        isLoadingBeefy, 
        isLoadingSexyDai, 
        isLoadingMorpho, 
        isLoadingPendle,
        isLoadingSparkSavings,
        isLoadingSparkLend,
      ])
    },
    [
      isLoadingAave, 
      isLoadingAaveStaking, 
      isLoadingBeefy, 
      isLoadingSexyDai, 
      isLoadingMorpho,
      isLoadingPendle,
      isLoadingSparkSavings,
      isLoadingSparkLend,
    ]
  )

  const allOpportunities = useMemo(() => [
    ...(aaveOpportunities || []),
    ...(aaveStakingOpportunities || []),
    ...(beefyOpportunities || []),
    ...(sexyDaiOpportunities || []),
    ...(morphoOpportunities || []),
    ...(pendleOpportunities || []),
    ...(sparkSavingsOpportunities || []),
    ...(sparkLendOpportunities || []),
  ], [
    aaveOpportunities, 
    aaveStakingOpportunities, 
    beefyOpportunities, 
    sexyDaiOpportunities, 
    morphoOpportunities, 
    pendleOpportunities,
    sparkSavingsOpportunities,
    sparkLendOpportunities,
  ])
  return { data: allOpportunities, isLoading }
}
