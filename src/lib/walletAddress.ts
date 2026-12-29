import { isAddress } from 'viem'
import { isSolanaAddress } from './solana'

export const isEvmAddress = (value: unknown): value is EvmAddressInternal =>
  typeof value === 'string' && isAddress(value, { strict: false })

/** An address a wallet of the portfolio can have: EVM or Solana. */
export const isWalletAddress = (value: unknown): value is WalletAddress => isEvmAddress(value) || isSolanaAddress(value)

/** EVM addresses ignore case, Solana ones don't. */
export const sameAddress = (a: string, b: string) => isEvmAddress(a) ? a.toLowerCase() === b.toLowerCase() : a === b
