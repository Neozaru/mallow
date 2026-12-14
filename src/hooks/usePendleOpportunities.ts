import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

export function usePendleOpportunities({ enabled } = { enabled: true }): AdapterOpportunities {
  return useAdapterOpportunities('pendle-pt', { enabled })
}
