import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

export function useAaveStakingOpportunities({ enabled } = { enabled: true }): AdapterOpportunities {
  return useAdapterOpportunities('aave-umbrella', { enabled })
}
