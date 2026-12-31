import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useEtherfiLiquidOpportunities = (): AdapterOpportunities => useAdapterOpportunities('etherfi-liquid')

export default useEtherfiLiquidOpportunities
