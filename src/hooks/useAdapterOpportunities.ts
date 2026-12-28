import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import createOpportunity from '@/lib/createOpportunity'
import { baseToShares } from '@/lib/lpUtils'
import { forceQuery } from '@/lib/forceRefresh'
import getChainName from '@/utils/getChainName'
import { AdapterError, kindFromHttpStatus } from '@/adapters/errors'
import { parseAdapterError, parseAdapterResult } from '@/adapters/serialize'
import type { AdapterId, AdapterResult, SolanaAdapterId } from '@/adapters/types'

const CLIENT_STALE_TIME = 30_000

/** Adapters run on the server (src/pages/api/adapters/[id].ts): the browser only fetches the result. */
async function fetchAdapterResult(id: AdapterId): Promise<AdapterResult> {
  const url = `/api/adapters/${id}`
  let res: Response
  try {
    res = await fetch(`${url}${forceQuery()}`)
  } catch (error) {
    throw new AdapterError('transient', `GET ${url}: ${(error as Error).message}`, { source: url, cause: error })
  }
  const text = await res.text()
  if (!res.ok) {
    throw parseAdapterError(text) ?? new AdapterError(kindFromHttpStatus(res.status), `GET ${url}: HTTP ${res.status}`, { source: url })
  }
  try {
    return parseAdapterResult(text)
  } catch (error) {
    throw new AdapterError('schema_changed', `GET ${url}: unexpected response`, { source: url, cause: error })
  }
}

function adapterQueryOptions(id: AdapterId) {
  return {
    queryKey: ['adapter', id],
    queryFn: () => fetchAdapterResult(id),
    // Short on purpose: the server caches for up to 10 min, a long client staleTime would stack on it.
    staleTime: CLIENT_STALE_TIME,
    refetchOnWindowFocus: false,
  }
}

/** Names shown to the user when an adapter fails. */
const SOURCE_NAMES: Record<AdapterId, string> = {
  'beefy': 'Beefy',
  'sky-ssr': 'Sky savings',
  'sdai-gnosis': 'sDAI',
  'morpho': 'Morpho',
  'aave-v3': 'Aave',
  'aave-umbrella': 'Aave Umbrella',
  'pendle-pt': 'Pendle',
  'spark-savings': 'Spark Savings',
  'sparklend': 'SparkLend',
  'fluid-lending': 'Fluid',
  'metamask-money': 'MetaMask Money',
  'aave-app': 'Aave App',
  'spiko': 'Spiko',
  'superstate': 'Superstate',
  'jupiter-lend': 'Jupiter Lend',
  'kamino-lend': 'Kamino',
}

export type AdapterOpportunities<O = YieldOpportunityOnChain> = {
  data: O[];
  isLoading: boolean;
  error?: unknown;
  /** The adapter, or "adapter (chain)" when only some chains failed. */
  failedSources: string[];
}

/**
 * Opportunities of one adapter, with risk applied. A failing adapter returns
 * `{ data: [], isLoading: false, error, failedSources }` so it never blocks the page.
 */
export function useAdapterOpportunities<Id extends AdapterId>(
  id: Id,
  { enabled = true }: { enabled?: boolean } = {}
): AdapterOpportunities<Id extends SolanaAdapterId ? YieldOpportunitySolana : YieldOpportunityOnChain> {
  type Row = Id extends SolanaAdapterId ? YieldOpportunitySolana : YieldOpportunityOnChain
  const { data, isLoading, error } = useQuery({ ...adapterQueryOptions(id), enabled })

  return useMemo<AdapterOpportunities<Row>>(() => {
    if (error) {
      console.error(`Adapter ${id} failed`, error)
      return { data: [], isLoading: false, error, failedSources: [SOURCE_NAMES[id]] }
    }
    if (!data) {
      return { data: [], isLoading, failedSources: [] }
    }
    data.partialFailures.forEach(({ chainId, error }) => console.warn(`Adapter ${id}: chain ${chainId} failed`, error))
    const opportunities = data.opportunities.map(({ lpSharePrice, ...opportunity }) => createOpportunity({
      ...opportunity,
      // Functions can't cross the wire: rebuilt here for the swap.
      convertPrincipalToLP: lpSharePrice === undefined
        ? undefined
        : (principal: bigint) => baseToShares(principal, lpSharePrice),
    })) as Row[] // an adapter's rows are all on EVM chains or all on Solana
    const failedSources = data.partialFailures.map(({ chainId }) =>
      chainId === undefined ? SOURCE_NAMES[id] : `${SOURCE_NAMES[id]} (${getChainName(chainId)})`)
    return { data: opportunities, isLoading: false, failedSources }
  }, [id, data, isLoading, error])
}
