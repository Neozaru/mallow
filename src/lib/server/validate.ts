import { isAddress, type Address, type Hex } from 'viem'
import mallowConfig from '@/mallow.config'
import { isSolanaAddress } from '@/lib/solana'
import { isWalletAddress } from '@/lib/walletAddress'

/**
 * Input validation of the read routes (src/pages/api). They are not a generic RPC proxy: each route
 * runs one fixed call shape, on a chain enabled in mallow.config, with well-formed inputs.
 */
export class BadRequestError extends Error {}

export function parseChainId(value: unknown): number {
  const chainId = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  if (!Number.isInteger(chainId) || !mallowConfig.enabledChains.some(c => c.id === chainId)) {
    throw new BadRequestError('Unsupported chain id')
  }
  return chainId
}

export function parseAddress(value: unknown, name = 'address'): Address {
  if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return value as Address
}

export function parseSolanaAddress(value: unknown, name = 'address'): SolanaAddress {
  if (!isSolanaAddress(value)) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return value
}

/** An EVM or a Solana address. */
export function parseWalletAddress(value: unknown, name = 'address'): WalletAddress {
  if (!isWalletAddress(value)) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return value
}

export function parseBytes32(value: unknown, name = 'bytes32'): Hex {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return value as Hex
}

/** Unsigned integer as a decimal string (bigint doesn't travel in JSON). */
export function parseUint(value: unknown, name = 'amount'): bigint {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return BigInt(value)
}

/** One address, lowercased; null when it isn't one. A shape check: the code sent to it is the real one. */
export function parseEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[a-z0-9-]{2,}$/.test(email) ? email : null
}

export function parseArray(value: unknown, name: string, maxLength: number): unknown[] {
  if (!Array.isArray(value) || value.length > maxLength) {
    throw new BadRequestError(`Invalid ${name}`)
  }
  return value
}

export function getManagerAddress(chainId: number): Address {
  const addresses = mallowConfig.mallowContractAddresses[chainId]
  if (!addresses) {
    throw new BadRequestError('No mallow contract on this chain')
  }
  return addresses.manager
}
