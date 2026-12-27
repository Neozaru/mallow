import { readFileSync } from 'node:fs'
import type { Address } from 'viem'
import type { AdapterId } from '@/adapters/types'

/**
 * A position that a test wallet holds. The tests read it on chain themselves and compare it with what the app shows.
 * - `erc4626`: convertToAssets(balance), on `rateFrom` when the share token itself is a bridged ERC-20.
 * - `beefy`: balance × getPricePerFullShare.
 * - `balance`: the token balance is the amount (aTokens, stake tokens, Pendle PTs).
 */
export type Holding = {
  adapter: AdapterId;
  chainId: number;
  token: Address;
  read: 'erc4626' | 'beefy' | 'balance';
  rateFrom?: { chainId: number; token: Address };
}

/** Public wallet used by the tests. Contracts and treasuries only, never someone's personal wallet. */
export type TestWallet = { address: Address; label: string; source: string; holds: Holding[] }

export const testWallets = JSON.parse(readFileSync(new URL('../wallets.json', import.meta.url), 'utf8')) as TestWallet[]
export const testAddresses = testWallets.map(w => w.address)
