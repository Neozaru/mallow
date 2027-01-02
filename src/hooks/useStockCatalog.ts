import { useQueries, useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/apiClient'
import { stockKey, type ListedStock, type StockListResponse, type StockPrice, type StockPricesResponse } from '@/lib/stocks'

/** The list changes rarely: the server keeps it 6 h. */
const LIST_STALE_TIME_MS = 3_600_000
/** A list without one of the issuers, or without its volumes yet (ADR 0027), is asked again soon. */
const PARTIAL_LIST_STALE_TIME_MS = 60_000
/** As long as the server keeps a price: asking again sooner would return the same one. */
const PRICE_STALE_TIME_MS = 60_000

/** Every tokenized stock, without prices (ADR 0018, 0019), the most traded first (ADR 0027). */
export function useStockList() {
  return useQuery({
    queryKey: ['stock-list'],
    queryFn: () => apiRequest<StockListResponse>('/api/stocks/list'),
    staleTime: ({ state }) => state.data?.failed.length || state.data?.volumesPending
      ? PARTIAL_LIST_STALE_TIME_MS : LIST_STALE_TIME_MS,
    // A server just started has no volume yet: the page gets them without a reload.
    refetchInterval: ({ state }) => state.data?.volumesPending ? PARTIAL_LIST_STALE_TIME_MS : false,
  })
}

/** `failed`: no price because a read failed. A `null` price without it: the stock has none. */
export type StockQuote = StockPrice & { isLoading: boolean; failed: boolean }

const NO_PRICE: StockPrice = { price: null, priceSource: null, change24h: null }

/**
 * The prices of the rows on screen, one request per page: a page already priced isn't asked again when another is added.
 * Returns `stockKey` → quote. After a failed request no older price is shown.
 */
export function useStockPrices(pages: ListedStock[][]): Map<string, StockQuote> {
  const results = useQueries({
    queries: pages.map(page => {
      const tokens = page.map(({ chainId, address }) => ({ chainId, address }))
      return {
        queryKey: ['stock-prices', page.map(stockKey)],
        queryFn: () => apiRequest<StockPricesResponse>('/api/stocks/prices', { tokens }),
        staleTime: PRICE_STALE_TIME_MS,
      }
    }),
  })

  return new Map(pages.flatMap((page, i) => {
    const { data, isError } = results[i]
    return page.map((stock): [string, StockQuote] => {
      const key = stockKey(stock)
      return [key, {
        ...((!isError && data?.prices[key]) || NO_PRICE),
        isLoading: !isError && !data,
        failed: isError || !!data?.failed.includes(key),
      }]
    })
  }))
}
