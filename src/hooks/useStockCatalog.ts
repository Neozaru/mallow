import { useQueries, useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/apiClient'
import type { StockListResponse, StockPrice, StockPricesResponse } from '@/lib/stocks'

/** The list changes rarely: the server keeps it 6 h. */
const LIST_STALE_TIME_MS = 3_600_000
/** As long as the server keeps a price: asking again sooner would return the same one. */
const PRICE_STALE_TIME_MS = 60_000

/** Every tokenized stock, without prices (ADR 0018). */
export function useStockList() {
  return useQuery({
    queryKey: ['stock-list'],
    queryFn: () => apiRequest<StockListResponse>('/api/stocks/list'),
    staleTime: LIST_STALE_TIME_MS,
  })
}

/** `failed`: no price because a read failed. A `null` price without it: the stock has none. */
export type StockQuote = StockPrice & { isLoading: boolean; failed: boolean }

const NO_PRICE: StockPrice = { price: null, priceSource: null, change24h: null }

/**
 * The prices of the rows on screen, one request per page: a page already priced isn't asked again when another is added.
 * Returns mint → quote. After a failed request no older price is shown.
 */
export function useStockPrices(pages: { address: SolanaAddress; symbol: string }[][]): Map<string, StockQuote> {
  const results = useQueries({
    queries: pages.map(page => {
      const mints = page.map(stock => stock.address)
      return {
        queryKey: ['stock-prices', mints],
        queryFn: () => apiRequest<StockPricesResponse>('/api/stocks/prices', { mints }),
        staleTime: PRICE_STALE_TIME_MS,
      }
    }),
  })

  return new Map(pages.flatMap((page, i) => {
    const { data, isError } = results[i]
    return page.map(({ address, symbol }): [string, StockQuote] => [address, {
      ...((!isError && data?.prices[address]) || NO_PRICE),
      isLoading: !isError && !data,
      failed: isError || !!data?.failed.includes(symbol),
    }])
  }))
}
