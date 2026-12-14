import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useBeefyOpportunities = (): AdapterOpportunities => useAdapterOpportunities('beefy')

export default useBeefyOpportunities
