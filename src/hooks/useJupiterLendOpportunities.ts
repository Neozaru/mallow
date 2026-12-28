import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useJupiterLendOpportunities = (): AdapterOpportunities<YieldOpportunitySolana> => useAdapterOpportunities('jupiter-lend')

export default useJupiterLendOpportunities
