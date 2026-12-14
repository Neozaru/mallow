import { useQuery } from '@tanstack/react-query';
import { apiRequest, type ApiError } from '@/lib/apiClient';

// Read by the server (GET /api/allowance): the browser has no RPC access.
// Same return shape as before for the caller: `data` is the allowance (bigint), plus error, isLoading, refetch.
const useTokenAllowance = ({ tokenAddress, ownerAddress, spenderAddress, chainId }) => {
  const enabled = !!tokenAddress && !!ownerAddress && !!spenderAddress && !!chainId
  const { data, ...query } = useQuery<bigint, ApiError>({
    queryKey: ['allowance', chainId, tokenAddress, ownerAddress, spenderAddress],
    queryFn: async () => {
      const params = new URLSearchParams({ chainId: String(chainId), token: tokenAddress, owner: ownerAddress, spender: spenderAddress })
      const { allowance } = await apiRequest<{ allowance: string }>(`/api/allowance?${params}`)
      return BigInt(allowance)
    },
    enabled,
  })
  return { ...query, data }
}

export default useTokenAllowance
