import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/apiClient'
import { forceQuery } from '@/lib/forceRefresh'
import { isSolanaAddress } from '@/lib/solana'
import { failedStockSources, stocksStatus, type StockRow, type StocksResponse, type StocksStatus } from '@/lib/stocks'

export type Stocks = {
  status: StocksStatus;
  rows: StockRow[];
  failedSources: string[];
}

/** The tokenized stocks of the Solana wallets among these (ADR 0017). Without one, nothing is requested. */
export default function useStocks(accountAddresses: WalletAddress[]): Stocks {
  const accounts = useMemo(() => accountAddresses.filter(isSolanaAddress), [accountAddresses])
  const enabled = accounts.length > 0

  // Under 'balances' so the Refresh button refetches it too (lib/forceRefresh).
  const { data, isPending, isError } = useQuery({
    queryKey: ['balances', 'stocks', accounts],
    queryFn: () => apiRequest<StocksResponse>(`/api/stocks${forceQuery()}`, { accounts }),
    enabled,
  })

  return useMemo(() => ({
    status: stocksStatus({ hasSolanaWallet: enabled, isPending, isError, answer: data }),
    rows: (enabled && data?.stocks) || [],
    failedSources: !enabled ? [] : [...(isError ? ['tokenized stocks'] : []), ...(data ? failedStockSources(data.failures) : [])],
  }), [enabled, isPending, isError, data])
}
