import { useAdapterOpportunities } from './useAdapterOpportunities'

const useBeefyOpportunities = (): LoadableData<YieldOpportunityOnChain[]> => useAdapterOpportunities('beefy')

export default useBeefyOpportunities
