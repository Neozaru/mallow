import { LRUCache } from 'lru-cache'
import { BALANCES_CACHE_MAX_ENTRIES, BALANCES_CACHE_TTL_MS } from './limits'
import { solanaRpc } from './solanaRpc'

/**
 * The SPL Token and Token-2022 programs.
 * https://github.com/solana-program/token/blob/main/interface/src/lib.rs
 * https://github.com/solana-program/token-2022/blob/main/README.md
 */
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']

export type SolanaBalance = {
  balance: bigint; // base units
  decimals: number;
  /** The RPC's `uiAmount`: with a Token-2022 display multiplier it isn't balance / 10^decimals. */
  uiAmount: number;
}

/** mint → balance of one wallet. A mint it holds no token account of is absent. */
export type SolanaWalletBalances = { fetchedAt: number; balances: Map<string, SolanaBalance> }

type TokenAccounts = {
  value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string; decimals: number; uiAmountString: string } } } } } }[];
}

type Params = { account: SolanaAddress; mints: Set<string> }

const cache = new LRUCache<string, SolanaWalletBalances, Params>({
  max: BALANCES_CACHE_MAX_ENTRIES,
  ttl: BALANCES_CACHE_TTL_MS,
  ttlResolution: 0, // read the clock on every access: exact expiry, and no timer
  // fetch() shares one in-flight promise between concurrent calls; a rejection is never stored.
  fetchMethod: async (_key, _stale, { context: { account, mints } }) => {
    const answers = await Promise.all(TOKEN_PROGRAMS.map(programId =>
      solanaRpc<TokenAccounts>('getTokenAccountsByOwner', [account, { programId }, { encoding: 'jsonParsed' }])))
    const balances = new Map<string, SolanaBalance>()
    for (const { value } of answers) {
      for (const item of value) {
        const { mint, tokenAmount } = item.account.data.parsed.info
        if (!mints.has(mint)) continue
        const { amount, decimals, uiAmountString } = tokenAmount
        if (!/^\d+$/.test(amount) || !Number.isInteger(decimals) || !Number.isFinite(Number(uiAmountString))) {
          throw new Error('Solana getTokenAccountsByOwner: unexpected tokenAmount')
        }
        // A wallet can have several token accounts of one mint.
        const sum = balances.get(mint) ?? { balance: BigInt(0), decimals, uiAmount: 0 }
        balances.set(mint, { balance: sum.balance + BigInt(amount), decimals, uiAmount: sum.uiAmount + Number(uiAmountString) })
      }
    }
    return { fetchedAt: Date.now(), balances }
  },
})

/** For tests. */
export function clearSolanaBalancesCache() {
  cache.clear()
}

/** Token balances of one wallet for these mints. Cached; `force` refetches. Throws when a read fails. */
export async function getSolanaWalletBalances(
  account: SolanaAddress,
  mints: SolanaAddress[],
  { force = false }: { force?: boolean } = {}
): Promise<SolanaWalletBalances> {
  // Case-sensitive: Solana addresses are never lowercased.
  const key = `${account}:${[...new Set(mints)].sort().join(',')}`
  const result = await cache.fetch(key, { forceRefresh: force, context: { account, mints: new Set(mints) } })
  if (!result) throw new Error('solana balances: no result')
  return result
}
