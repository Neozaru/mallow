import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useSpikoOpportunities = (): AdapterOpportunities => useAdapterOpportunities('spiko')

export default useSpikoOpportunities
