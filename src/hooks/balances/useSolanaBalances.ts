import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { formatUnits } from 'viem'
import { uniq } from 'lodash'
import solanaStablecoinMints from '@/constants/solanaStablecoinMints'
import { apiRequest } from '@/lib/apiClient'
import { forceQuery } from '@/lib/forceRefresh'
import { positionFromBalance } from '@/lib/positionFromBalance'
import type { SolanaPositionEntry } from '@/pages/api/positions/[id]'
import type { SolanaBalanceEntry } from '@/pages/api/solana/balances'
import { useAdapterOpportunities } from '../useAdapterOpportunities'

/**
 * Positions of Solana wallets (ADR 0016): spot stablecoins and Jupiter jlTokens are token balances
 * (POST /api/solana/balances), Kamino deposits are not in the wallet (POST /api/positions/kamino-lend).
 * With no address, nothing is requested.
 */
export function useSolanaBalances(accountAddresses: SolanaAddress[]): LoadableData<YieldPositionSolana[]> {
  const enabled = accountAddresses.length > 0
  const jupiter = useAdapterOpportunities('jupiter-lend', { enabled })
  const kamino = useAdapterOpportunities('kamino-lend', { enabled })

  const mints = useMemo(
    () => [...solanaStablecoinMints.map(t => t.mint), ...jupiter.data.map(o => o.poolTokenAddress)],
    [jupiter.data]
  )

  // Both under 'balances' so the Refresh button refetches them too (lib/forceRefresh).
  const tokenBalances = useQuery({
    queryKey: ['balances', 'solana', accountAddresses, mints],
    queryFn: () => apiRequest<{ balances: SolanaBalanceEntry[]; fetchedAt: number }>(`/api/solana/balances${forceQuery()}`, {
      accounts: accountAddresses,
      tokens: mints,
    }),
    enabled: enabled && !jupiter.isLoading,
  })
  const deposits = useQuery({
    queryKey: ['balances', 'positions', 'kamino-lend', accountAddresses],
    queryFn: () => apiRequest<{ positions: SolanaPositionEntry[]; fetchedAt: number }>('/api/positions/kamino-lend', {
      accounts: accountAddresses,
    }),
    enabled,
  })

  const isLoading = enabled && (jupiter.isLoading || kamino.isLoading || tokenBalances.isLoading || deposits.isLoading)

  return useMemo(() => {
    if (!enabled) return { data: [], isLoading: false, failedSources: [] }
    if (isLoading) return { data: [], isLoading: true, failedSources: [] }

    const fromTokens = (tokenBalances.data?.balances ?? []).flatMap((entry): YieldPositionSolana[] => {
      const { accountAddress, tokenAddress, decimals } = entry
      const balance = BigInt(entry.balance)
      if (entry.status !== 'success' || balance === BigInt(0)) return []
      const jlToken = jupiter.data.find(o => o.poolTokenAddress === tokenAddress)
      if (jlToken) return [positionFromBalance(jlToken, accountAddress, balance)]
      const spot = solanaStablecoinMints.find(t => t.mint === tokenAddress)
      if (!spot) return []
      const formattedBalance = formatUnits(balance, decimals)
      return [{
        id: `spot-${spot.symbol.toLowerCase()}-solana`,
        accountAddress,
        symbol: spot.symbol,
        poolTokenAddress: tokenAddress,
        poolAddress: tokenAddress,
        balance,
        balanceUnderlying: parseFloat(formattedBalance),
        formattedBalance,
        platform: 'spot',
        poolName: `Spot ${spot.symbol}`,
        chainId: 'solana',
        apy: 0,
        type: 'onchain',
        isSpot: true,
      }]
    })
    const fromDeposits = (deposits.data?.positions ?? []).flatMap(({ accountAddress, poolAddress, balance }) => {
      const reserve = kamino.data.find(o => o.poolAddress === poolAddress)
      // No row without its opportunity: then the Kamino adapter failed, and is listed below.
      return reserve ? [positionFromBalance(reserve, accountAddress, BigInt(balance))] : []
    })

    const hasFailedBalance = !!tokenBalances.error || !!tokenBalances.data?.balances.some(b => b.status === 'failure')
    const failedSources = uniq([
      ...jupiter.failedSources,
      ...kamino.failedSources,
      ...(hasFailedBalance ? ['Solana balances'] : []),
      ...(deposits.error ? ['Kamino'] : []),
    ])
    return { data: [...fromTokens, ...fromDeposits], isLoading: false, failedSources }
  }, [enabled, isLoading, jupiter.data, jupiter.failedSources, kamino.data, kamino.failedSources,
    tokenBalances.data, tokenBalances.error, deposits.data, deposits.error])
}
