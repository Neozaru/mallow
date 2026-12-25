import { useAdapterOpportunities, type AdapterOpportunities } from './useAdapterOpportunities'

const useMetaMaskMoneyOpportunities = (): AdapterOpportunities => useAdapterOpportunities('metamask-money')

export default useMetaMaskMoneyOpportunities
