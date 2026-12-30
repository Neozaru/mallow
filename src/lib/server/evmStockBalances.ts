/**
 * What EVM wallets hold of tokenized stocks (ADR 0019). Server only, read-only: `balanceOf` of every listed token, then
 * `uiMultiplier()` of the held ones (https://docs.base.org/specifications/b20/tokenized-stocks).
 */
import { formatUnits, parseAbi, parseUnits } from 'viem'
import { getServerClient } from '@/adapters/context/server'
import type { CoinbaseStockVersion, Holding } from '@/lib/stocks'
import { balanceKey, getChainBalances } from './balancesCache'
import { STOCK_BALANCES_BATCH_BYTES } from './limits'

/** ERC-8056: https://eips.ethereum.org/EIPS/eip-8056. 18 decimals. */
const multiplierAbi = parseAbi(['function uiMultiplier() view returns (uint256)'])
const ONE = parseUnits('1', 18)

export type EvmStockHoldings = {
  /** Token address (as in `tokens`) → what the wallets hold of it, summed. A token none holds is absent. */
  holdings: Map<EvmAddressInternal, Holding>;
  /** Wallets with something that couldn't be read: they may hold more than `holdings` says. */
  failedWallets: EvmAddressInternal[];
  /** Oldest balance read. */
  fetchedAt: number;
}

/**
 * `uiMultiplier()` of these tokens (18 decimals), in one multicall, from the chain: the list's can be 6 h old. Never
 * throws: null for a token that couldn't be read.
 */
export async function readUiMultipliers(chainId: number, tokens: EvmAddressInternal[]): Promise<(bigint | null)[]> {
  if (!tokens.length) return []
  try {
    const results = await getServerClient(chainId).multicall({
      allowFailure: true,
      batchSize: STOCK_BALANCES_BATCH_BYTES,
      contracts: tokens.map(address => ({
        address: address.toLowerCase() as EvmAddressInternal,
        abi: multiplierAbi,
        functionName: 'uiMultiplier' as const,
      })),
    })
    return results.map(result => result.status === 'success' && result.result > BigInt(0) ? result.result : null)
  } catch (error) {
    console.error(`stocks: chain ${chainId} multipliers failed:`, (error as Error).name)
    return tokens.map(() => null)
  }
}

/** A multiplier as a number: shares per token. */
export const sharesPerToken = (multiplier: bigint) => Number(formatUnits(multiplier, 18))

/** Never throws. A failed read is never an amount of 0. `force` refetches the balances. */
export async function readEvmStockHoldings(
  chainId: number,
  accounts: EvmAddressInternal[],
  tokens: CoinbaseStockVersion[],
  { force = false }: { force?: boolean } = {}
): Promise<EvmStockHoldings> {
  // EVM addresses ignore case, but viem refuses a wrong checksum: call with lowercase ones.
  const addresses = tokens.map(token => token.address.toLowerCase() as EvmAddressInternal)
  const failed = new Set<EvmAddressInternal>()
  const raw = new Map<CoinbaseStockVersion, { balance: bigint; holders: EvmAddressInternal[] }>()
  let fetchedAt = Date.now()

  // One account at a time (cached 60 s), so a failure names the wallet.
  await Promise.all(accounts.map(async account => {
    try {
      const wallet = await getChainBalances(chainId, [account.toLowerCase() as EvmAddressInternal], addresses,
        { force, batchSize: STOCK_BALANCES_BATCH_BYTES })
      fetchedAt = Math.min(fetchedAt, wallet.fetchedAt)
      tokens.forEach((token, i) => {
        const entry = wallet.balances.get(balanceKey(account, addresses[i]))
        if (entry?.status !== 'success') {
          failed.add(account)
          return
        }
        const balance = BigInt(entry.balance)
        if (balance === BigInt(0)) return
        const held = raw.get(token) ?? { balance: BigInt(0), holders: [] }
        raw.set(token, { balance: held.balance + balance, holders: [...held.holders, account] })
      })
    } catch (error) {
      failed.add(account)
      console.error(`stocks: chain ${chainId} wallet read failed:`, (error as Error).name)
    }
  }))

  const held = [...raw.keys()]
  const multipliers = await readUiMultipliers(chainId, held.map(token => token.address))

  const holdings = new Map<EvmAddressInternal, Holding>()
  held.forEach((token, i) => {
    const { balance, holders } = raw.get(token)!
    const multiplier = multipliers[i]
    if (multiplier === null) {
      holders.forEach(account => failed.add(account))
      return
    }
    holdings.set(token.address, {
      tokens: Number(formatUnits(balance, token.decimals)),
      shares: Number(formatUnits(balance * multiplier / ONE, token.decimals)), // as balanceOfUI
    })
  })
  return { holdings, failedWallets: accounts.filter(account => failed.has(account)), fetchedAt }
}
