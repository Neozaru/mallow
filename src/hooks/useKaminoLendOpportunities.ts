import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useKaminoLendOpportunities = (): AdapterOpportunities<YieldOpportunitySolana> => useAdapterOpportunities('kamino-lend')

export default useKaminoLendOpportunities
