import type { QueryClient } from '@tanstack/react-query'

/**
 * Cache bypass of the Refresh button. While a forced refresh runs, the queries that call our server
 * caches (adapters, balances) add `force=1` to their request, so the server refetches and stores the result.
 */
let forcing = false

/** Query string to append to the URL of a cached server route. */
export const forceQuery = () => (forcing ? '?force=1' : '')

const FORCED_QUERY_KEYS = ['adapter', 'balances']

/** Refetch every active adapter and balances query, bypassing the server caches. */
export async function refreshAllForced(queryClient: QueryClient) {
  forcing = true
  try {
    await Promise.all(FORCED_QUERY_KEYS.map(key => queryClient.refetchQueries({ queryKey: [key] })))
  } finally {
    forcing = false
  }
}

/** Oldest `fetchedAt` (epoch ms) of the adapter and balances data in the query cache, if any. */
export function oldestFetchedAt(queryClient: QueryClient): number | undefined {
  const times = queryClient.getQueryCache()
    .findAll({ predicate: query => FORCED_QUERY_KEYS.includes(query.queryKey[0] as string) })
    .map(query => (query.state.data as { fetchedAt?: number } | undefined)?.fetchedAt)
    .filter((t): t is number => typeof t === 'number')
  return times.length ? Math.min(...times) : undefined
}
