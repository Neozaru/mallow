/**
 * What EVM wallets hold of tokenized stocks on one chain (ADR 0019). Server only, read-only: `balanceOf` of every listed
 * token, then what turns a held one into shares: `uiMultiplier()` for Coinbase
 * (https://docs.base.org/specifications/b20/tokenized-stocks), `convertToAssets` for a wrapped bToken (ERC-4626,
 * https://eips.ethereum.org/EIPS/eip-4626). A bToken's own balance is already in shares.
 */
import { formatUnits, parseAbi, parseUnits } from 'viem'
import { getServerClient } from '@/adapters/context/server'
import type { EvmStockVersion, Holding } from '@/lib/stocks'
import { balanceKey, getChainBalances } from './balancesCache'
import { STOCK_BALANCES_BATCH_BYTES } from './limits'

/** ERC-8056: https://eips.ethereum.org/EIPS/eip-8056 (18 decimals), and ERC-4626. */
const sharesAbi = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function convertToAssets(uint256 shares) view returns (uint256)',
])
const ONE = parseUnits('1', 18)

export type EvmStockHoldings = {
  /**
   * Token address (as in `tokens`) → what the wallets hold of it, summed, and which ones (in `accounts` order). A token
   * none holds is absent.
   */
  holdings: Map<EvmAddressInternal, Holding & { holders: EvmAddressInternal[] }>;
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
        abi: sharesAbi,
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

/** `tokens`: those of this chain. Never throws. A failed read is never an amount of 0. `force` refetches the balances. */
export async function readEvmStockHoldings(
  chainId: number,
  accounts: EvmAddressInternal[],
  tokens: EvmStockVersion[],
  { force = false }: { force?: boolean } = {}
): Promise<EvmStockHoldings> {
  // EVM addresses ignore case, but viem refuses a wrong checksum: call with lowercase ones.
  const addresses = tokens.map(token => token.address.toLowerCase() as EvmAddressInternal)
  const failed = new Set<EvmAddressInternal>()
  const raw = new Map<EvmStockVersion, { balance: bigint; holders: EvmAddressInternal[] }>()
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
  // The tokens whose shares need one more read: the multiplier, or what a wrapped balance is worth.
  const asked = held.filter(token => token.shares !== 'rebasing')
  const answers = new Map<EvmStockVersion, bigint>()
  if (asked.length) {
    try {
      // From the chain, not the list, which can be 6 h old.
      const results = await getServerClient(chainId).multicall({
        allowFailure: true,
        batchSize: STOCK_BALANCES_BATCH_BYTES,
        contracts: asked.map(token => ({
          address: token.address.toLowerCase() as EvmAddressInternal,
          abi: sharesAbi,
          ...(token.shares === 'erc4626'
            ? { functionName: 'convertToAssets' as const, args: [raw.get(token)!.balance] as const }
            : { functionName: 'uiMultiplier' as const }),
        })),
      })
      results.forEach((result, i) => {
        const value = result.result as bigint | undefined
        if (result.status === 'success' && value! > BigInt(0)) answers.set(asked[i], value!)
      })
    } catch (error) {
      console.error(`stocks: chain ${chainId} share reads failed:`, (error as Error).name)
    }
  }

  const holdings: EvmStockHoldings['holdings'] = new Map()
  held.forEach(token => {
    const { balance, holders } = raw.get(token)!
    const answer = answers.get(token)
    const shares = token.shares === 'rebasing' ? balance
      : answer === undefined ? null
        : token.shares === 'erc4626' ? answer : balance * answer / ONE // as balanceOfUI
    if (shares === null) {
      holders.forEach(account => failed.add(account))
      return
    }
    holdings.set(token.address, {
      tokens: Number(formatUnits(balance, token.decimals)),
      shares: Number(formatUnits(shares, token.decimals)), // a bToken has the decimals of its wrapper (18)
      // Filtered from `accounts`: the wallets' reads end in any order.
      holders: accounts.filter(account => holders.includes(account)),
    })
  })
  return { holdings, failedWallets: accounts.filter(account => failed.has(account)), fetchedAt }
}
