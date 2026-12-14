import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

export function useAaveOpportunities({ enabled } = { enabled: true }): AdapterOpportunities {
  return useAdapterOpportunities('aave-v3', { enabled })
}
