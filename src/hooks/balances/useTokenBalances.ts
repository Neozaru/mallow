import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Address } from 'viem';
import { uniq } from 'lodash';
import getChainName from '@/utils/getChainName';
import getSupportedChainIds from '@/utils/getSupportedChainIds';
import { apiRequest } from '@/lib/apiClient';
import { forceQuery } from '@/lib/forceRefresh';
import type { BalanceEntry } from '@/pages/api/balances';

type TokenBalance = {
  tokenAddress: Address;
  chainId: number;
  accountAddress: Address;
  balance: bigint;
}
const supportedChainIds = getSupportedChainIds()
export function useTokenBalances(accountAddresses: Address[], tokenConfigs: TokenConfig[]): LoadableData<TokenBalance[]> {

  // Ensures that we only attempt to fetch balances for tokens on supported chains, which prevents errors from unsupported chains and also reduces the number of calls we need to make.
  const filteredTokenConfigs = useMemo(() => {
    return tokenConfigs.filter(tc => supportedChainIds.includes(tc.chainId))
  }, [tokenConfigs]);

  const hasCalls = !!accountAddresses?.length && !!filteredTokenConfigs.length

  // Balances are read by the server (POST /api/balances): the browser has no RPC access.
  const { data, error, isLoading: isQueryLoading, isFetching, refetch } = useQuery({
    queryKey: ['balances', accountAddresses, filteredTokenConfigs],
    queryFn: () => apiRequest<{ balances: BalanceEntry[]; fetchedAt: number }>(`/api/balances${forceQuery()}`, {
      accounts: accountAddresses,
      tokens: filteredTokenConfigs.map(({ address, chainId }) => ({ address, chainId })),
    }),
    enabled: hasCalls,
  })
  return useMemo(() => {
    if (isQueryLoading) {
      return { isLoading: true, data: [], error, failedSources: [] }
    }
    // The whole request failed, or the server couldn't read a chain (its entries are 'failure', with a 0 balance).
    const failedSources = error
      ? ['on-chain balances']
      : uniq(data?.balances.filter(({ status }) => status === 'failure').map(({ chainId }) => `${getChainName(chainId)} balances`))
    const balances = data?.balances.map(({ accountAddress, tokenAddress, chainId, status, balance }) => ({
      balance: status === 'success' ? BigInt(balance) : BigInt(0),
      tokenAddress,
      accountAddress,
      chainId
    })) || []
    return { isLoading: false, error, data: balances, isFetching, refetch, failedSources }
  }, [data, isQueryLoading, error, isFetching, refetch])
}
