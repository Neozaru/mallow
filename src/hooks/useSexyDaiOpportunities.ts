import { useAdapterOpportunities } from './useAdapterOpportunities'

const useSexyDaiOpportunities = (): LoadableData<YieldOpportunityOnChain[]> => useAdapterOpportunities('sdai-gnosis')

export default useSexyDaiOpportunities
