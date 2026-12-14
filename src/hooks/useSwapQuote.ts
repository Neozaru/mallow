import encodeProtocolName from '@/lib/encodeProtocolName'
import getMallowManagerContractAddressForChain from '@/lib/getMallowManagerContractAddressForChain'
import getStablecoinAddress from '@/lib/getStablecoinAddress'
import { apiRequest, type ApiError } from '@/lib/apiClient'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

// Only the READ of the quote changed: previewExecuteOperation (view) is called by the server
// (POST /api/swap-quote). Transactions are still built and sent by useSwap / useApproveSwap.
const useSwapQuote = ({ fromOpportunity, toOpportunity, baseAmountIn }) => {
  const requestBody = useMemo(() => {
    if (!fromOpportunity || !toOpportunity || baseAmountIn === BigInt(0)) {
      return undefined
    }
    const { symbol, chainId } = fromOpportunity
    if (!getMallowManagerContractAddressForChain(chainId)) {
      return undefined
    }
    return {
      chainId,
      baseAssetAddress: getStablecoinAddress({ symbol, chainId }),
      fromProtocol: encodeProtocolName(fromOpportunity.platform),
      toProtocol: encodeProtocolName(toOpportunity.platform),
      fromPoolAddress: fromOpportunity.poolAddress,
      toPoolAddress: toOpportunity.poolAddress,
      fromLpTokenAddress: fromOpportunity.poolTokenAddress,
      amountIn: baseAmountIn.toString(),
      toLpTokenAddress: toOpportunity.poolTokenAddress,
    }
  }, [fromOpportunity, toOpportunity, baseAmountIn])

  return useQuery<bigint[], ApiError>({
    queryKey: ['swap-quote', requestBody],
    queryFn: async () => {
      const { quote } = await apiRequest<{ quote: string[] }>('/api/swap-quote', requestBody)
      return quote.map(BigInt) // useSwap reads quote[1] as a bigint
    },
    enabled: !!requestBody,
  })
}

export default useSwapQuote
