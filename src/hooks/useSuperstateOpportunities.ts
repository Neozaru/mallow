import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useSuperstateOpportunities = (): AdapterOpportunities => useAdapterOpportunities('superstate')

export default useSuperstateOpportunities
