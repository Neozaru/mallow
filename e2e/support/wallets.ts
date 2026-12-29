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
export type TestWallet = {
  address: Address;
  label: string;
  source: string;
  holds: Holding[];
  /** Over a billion dollars: no real user's total is that long, so it stays out of the page width checks. */
  skipLayout?: boolean;
}

export const testWallets = JSON.parse(readFileSync(new URL('../wallets.json', import.meta.url), 'utf8')) as TestWallet[]
export const testAddresses = testWallets.map(w => w.address)
export const layoutAddresses = testWallets.filter(w => !w.skipLayout).map(w => w.address)

/** Public Solana wallet: a company's or a protocol's, never someone's personal wallet. It holds these tokens as is. */
export type SolanaTestWallet = {
  address: string;
  label: string;
  source: string;
  holds: { symbol: string; mint: string }[];
}

export const solanaWallets = JSON.parse(readFileSync(new URL('../solana-wallets.json', import.meta.url), 'utf8')) as SolanaTestWallet[]

/** Public pools that hold a tokenized stock (ADR 0017, 0019): Solana ones (`mint`) and Base ones (`token`). */
export type StockTestWallet = {
  address: string;
  label: string;
  source: string;
  holds: { symbol: string; mint?: string; token?: string }[];
}

export const stockWallets = JSON.parse(readFileSync(new URL('../stock-wallets.json', import.meta.url), 'utf8')) as StockTestWallet[]
export const stockAddresses = stockWallets.map(w => w.address)
export const solanaStockAddresses = stockAddresses.filter(address => !address.startsWith('0x'))
