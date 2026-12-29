import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/apiClient'
import { forceQuery } from '@/lib/forceRefresh'
import { failedStockSources, stocksStatus, type StockRow, type StocksResponse, type StocksStatus } from '@/lib/stocks'

export type Stocks = {
  status: StocksStatus;
  rows: StockRow[];
  failedSources: string[];
}

/** The tokenized stocks of these wallets, EVM and Solana (ADR 0017, 0019). Without a wallet, nothing is requested. */
export default function useStocks(accountAddresses: WalletAddress[]): Stocks {
  const enabled = accountAddresses.length > 0

  // Under 'balances' so the Refresh button refetches it too (lib/forceRefresh).
  const { data, isPending, isError } = useQuery({
    queryKey: ['balances', 'stocks', accountAddresses],
    queryFn: () => apiRequest<StocksResponse>(`/api/stocks${forceQuery()}`, { accounts: accountAddresses }),
    enabled,
  })

  return useMemo(() => ({
    status: stocksStatus({ hasWallet: enabled, isPending, isError, answer: data }),
    rows: (enabled && data?.stocks) || [],
    failedSources: !enabled ? [] : [...(isError ? ['tokenized stocks'] : []), ...(data ? failedStockSources(data.failures) : [])],
  }), [enabled, isPending, isError, data])
}
