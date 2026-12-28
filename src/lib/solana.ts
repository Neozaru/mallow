/** Solana helpers, no library (ADR 0016). */

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/**
 * Base58 that decodes to exactly 32 bytes. Solana addresses have no checksum: a typo can be another valid, empty
 * address. An `0x…` string is never one (`0` is not in the alphabet).
 */
export function isSolanaAddress(value: unknown): value is SolanaAddress {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false
  let decoded = BigInt(0)
  for (const char of value) {
    const digit = BASE58.indexOf(char)
    if (digit < 0) return false
    decoded = decoded * BigInt(58) + BigInt(digit)
  }
  const zeroBytes = value.length - value.replace(/^1+/, '').length // each leading "1" is one zero byte
  const otherBytes = decoded === BigInt(0) ? 0 : Math.ceil(decoded.toString(16).length / 2)
  return zeroBytes + otherBytes === 32
}

/** For addresses written in the code: throws on a wrong one. */
export function solanaAddress(value: string): SolanaAddress {
  if (!isSolanaAddress(value)) throw new Error(`Not a Solana address: ${value}`)
  return value
}

/** True for an opportunity of an EVM chain: what the swap and the EVM balance reads take. */
export const isEvmOpportunity = <T extends { chainId: ChainIdAny }>(opportunity: T): opportunity is Extract<T, { chainId: number }> =>
  typeof opportunity.chainId === 'number'
