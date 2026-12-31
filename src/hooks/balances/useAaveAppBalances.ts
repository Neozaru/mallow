import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Address, formatUnits } from 'viem';
import { apiRequest } from '@/lib/apiClient';
import type { PositionEntry } from '@/pages/api/positions/[id]';

/**
 * Aave App savings. Each account has its own APY, so positions come from POST /api/positions/aave-app
 * instead of balanceOf on public opportunities (ADR 0009).
 */
export function useAaveAppBalances(accountAddresses: Address[]): LoadableData<YieldPositionOnChain[]> {
  const { data, isLoading, error, refetch } = useQuery({
    // Under 'balances' so the Refresh button refetches it too (lib/forceRefresh).
    queryKey: ['balances', 'positions', 'aave-app', accountAddresses],
    queryFn: () => apiRequest<{ positions: PositionEntry[]; fetchedAt: number }>('/api/positions/aave-app', {
      accounts: accountAddresses,
    }),
    enabled: !!accountAddresses?.length,
  })

  return useMemo(() => {
    if (error) {
      console.error('Aave App positions failed', error)
    }
    const balances: YieldPositionOnChain[] = data?.positions.map(position => {
      const balance = BigInt(position.balance)
      // The balance is a USD amount, not a number of tokens.
      const formattedBalance = formatUnits(balance, position.poolTokenDecimals)
      return {
        ...position,
        id: `aave-app-${position.chainId}`,
        symbol: 'USD',
        platform: 'aave',
        poolName: 'Aave App Savings',
        type: 'onchain',
        poolAddress: position.poolTokenAddress,
        rateToPrincipal: 1,
        // iconTokens: what the Stable Vault takes, a fixed list (docs/protocols/aave-app.md).
        metadata: { link: 'https://aave.com/app', iconTokens: ['USDC', 'USDT', 'GHO'] },
        balance,
        balanceUnderlying: parseFloat(formattedBalance),
        formattedBalance,
      }
    }) || []
    return { data: balances, isLoading, error, refetch, failedSources: error ? ['Aave App'] : [] }
  }, [data, isLoading, error, refetch])
}
