import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useMorphoOpportunities = (): AdapterOpportunities => useAdapterOpportunities('morpho')

export default useMorphoOpportunities
