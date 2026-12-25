import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useSparkSavingsOpportunities = (): AdapterOpportunities => useAdapterOpportunities('spark-savings')

export default useSparkSavingsOpportunities
