import { LRUCache } from 'lru-cache'
import { erc20Abi, type Address } from 'viem'
import { getServerClient } from '@/adapters/context/server'
import { BALANCES_CACHE_MAX_ENTRIES, BALANCES_CACHE_TTL_MS, SHORT_CACHE_TTL_MS } from './limits'

export type ChainBalance = { status: 'success' | 'failure'; balance: string }
/** `${account}|${token}` (lowercase) → balance, for one chain. */
export type ChainBalances = { fetchedAt: number; balances: Map<string, ChainBalance> }

export const balanceKey = (account: string, token: string) => `${account.toLowerCase()}|${token.toLowerCase()}`

/** Cache key: (chainId, sorted accounts, sorted tokens), case-insensitive. */
export function balancesCacheKey(chainId: number, accounts: string[], tokens: string[]): string {
  const sorted = (list: string[]) => [...new Set(list.map(a => a.toLowerCase()))].sort().join(',')
  return `${chainId}:${sorted(accounts)}:${sorted(tokens)}`
}

/** Multicall calldata per eth_call, in bytes. */
const DEFAULT_BATCH_BYTES = 512 // 1024 default value fails with Alchemy when tracking too many addresses

type Params = { chainId: number; accounts: Address[]; tokens: Address[]; batchSize: number }

const cache = new LRUCache<string, ChainBalances, Params>({
  max: BALANCES_CACHE_MAX_ENTRIES,
  ttl: BALANCES_CACHE_TTL_MS,
  ttlResolution: 0, // read the clock on every access: exact expiry, and no timer
  // fetch() shares one in-flight promise between concurrent calls; a rejection is never stored.
  fetchMethod: async (_key, _stale, { options, context }) => {
    const { chainId, accounts, tokens, batchSize } = context
    const pairs = accounts.flatMap(account => tokens.map(token => ({ account, token })))
    const read = (list: typeof pairs, bytes: number) => getServerClient(chainId).multicall({
      allowFailure: true,
      batchSize: bytes,
      contracts: list.map(({ account, token }) => ({
        address: token,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [account] as const,
      })),
    })
    const results = await read(pairs, batchSize)
    // A provider that refuses a larger eth_call fails every read in it: read those again in default ones.
    const refused = results.flatMap((result, i) => result.status === 'success' ? [] : [i])
    if (batchSize > DEFAULT_BATCH_BYTES && refused.length) {
      console.warn(`balances: chain ${chainId}: ${refused.length} reads failed in ${batchSize}-byte calls, reading again`)
      const again = await read(refused.map(i => pairs[i]), DEFAULT_BATCH_BYTES)
      refused.forEach((at, i) => { results[at] = again[i] })
    }
    const balances = new Map<string, ChainBalance>()
    let failed = false
    results.forEach((result, i) => {
      const key = balanceKey(pairs[i].account, pairs[i].token)
      if (result.status === 'success') {
        balances.set(key, { status: 'success', balance: result.result.toString() })
      } else {
        failed = true
        balances.set(key, { status: 'failure', balance: '0' })
      }
    })
    // Same rule as adapters: a partial failure is retried soon.
    if (failed) options.ttl = Math.min(BALANCES_CACHE_TTL_MS, SHORT_CACHE_TTL_MS)
    return { fetchedAt: Date.now(), balances }
  },
})

/** For tests. */
export function clearBalancesCache() {
  cache.clear()
}

/**
 * balanceOf(account) for every (account, token) of one chain, via multicall. Cached per
 * (chainId, accounts, tokens); `force` refetches and stores the fresh result. A balance that couldn't be
 * read has `status: 'failure'`. Throws when the whole chain read fails (never cached).
 */
export async function getChainBalances(
  chainId: number,
  accounts: Address[],
  tokens: Address[],
  { force = false, batchSize = DEFAULT_BATCH_BYTES }: { force?: boolean; batchSize?: number } = {}
): Promise<ChainBalances> {
  const dedupe = (list: Address[]) => [...new Map(list.map(a => [a.toLowerCase(), a])).values()]
  const key = balancesCacheKey(chainId, accounts, tokens)
  const result = await cache.fetch(key, {
    forceRefresh: force,
    context: { chainId, accounts: dedupe(accounts), tokens: dedupe(tokens), batchSize },
  })
  if (!result) throw new Error(`balances: chain ${chainId}: no result`)
  return result
}
