import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useSparkLendOpportunities = (): AdapterOpportunities => useAdapterOpportunities('sparklend')

export default useSparkLendOpportunities
