import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useSexyDaiOpportunities = (): AdapterOpportunities => useAdapterOpportunities('sdai-gnosis')

export default useSexyDaiOpportunities
