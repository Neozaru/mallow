import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useFluidOpportunities = (): AdapterOpportunities => useAdapterOpportunities('fluid-lending')

export default useFluidOpportunities
