import { describe, expect, it } from 'vitest'
import { isEvmOpportunity, isSolanaAddress, solanaAddress } from './solana'

describe('isSolanaAddress', () => {
  it('accepts base58 addresses of 32 bytes', () => {
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true) // USDC mint
    expect(isSolanaAddress('So11111111111111111111111111111111111111112')).toBe(true) // wrapped SOL mint
    expect(isSolanaAddress('11111111111111111111111111111111')).toBe(true) // system program: 32 zero bytes
  })

  it('refuses other strings', () => {
    expect(isSolanaAddress('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')).toBe(false)
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1O')).toBe(false) // O is not base58
    expect(isSolanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGG')).toBe(false) // too few bytes
    expect(isSolanaAddress('z'.repeat(44))).toBe(false) // too many bytes
    expect(isSolanaAddress('1'.repeat(33))).toBe(false)
    expect(isSolanaAddress('')).toBe(false)
    expect(isSolanaAddress(undefined)).toBe(false)
    expect(() => solanaAddress('nope')).toThrow()
  })
})

it('isEvmOpportunity leaves Solana rows out', () => {
  expect(([{ chainId: 1 }, { chainId: 'solana' }] as const).filter(isEvmOpportunity)).toEqual([{ chainId: 1 }])
})
