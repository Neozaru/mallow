import { describe, expect, it } from 'vitest'
import {
  emptySynced, isSyncedSettings, mergeSynced, nextSyncStep, sameSynced, toSynced, type SyncedPosition, type SyncedSettings,
} from './accountSettings'
import { solanaAddress } from './solana'

const EVM = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const OTHER = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const SOLANA = solanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')

const position = (id: string, usd = 100): SyncedPosition => ({
  id, symbol: 'Bank', poolName: 'Bank', type: 'manual', apy: 0.05, balanceUsd: usd, balanceUnderlying: usd, balance: `${usd}`, formattedBalance: `${usd}`,
})
const list = (addresses: `0x${string}`[], manualPositions: SyncedPosition[] = []): SyncedSettings =>
  ({ onChainAccounts: addresses.map(address => ({ address, chainType: 'evm' as const })), manualPositions })

describe('what is synced', () => {
  it('is wallets and manual positions, never the exchange keys', () => {
    const browser = {
      apiKeys: { binanceApiKey: 'secret' },
      onChainAccounts: [{ address: SOLANA, chainType: 'solana' as const }],
      manualPositions: [{ ...position('a'), balance: BigInt(100), extra: true }],
    }
    const synced = toSynced(browser)
    expect(synced).toEqual({ onChainAccounts: browser.onChainAccounts, manualPositions: [position('a')] })
    expect(JSON.stringify(synced)).not.toContain('secret')
    expect(isSyncedSettings(synced)).toBe(true)
    expect(isSyncedSettings({ ...synced, apiKeys: {} })).toBe(false)
  })
})

describe('merge', () => {
  it('keeps every wallet once (EVM ignores case, Solana does not) and both versions of a position', () => {
    const account = list([EVM], [position('a', 100)])
    const browser = list([EVM.toLowerCase() as `0x${string}`, OTHER], [position('a', 200)])
    const merged = mergeSynced(account, browser)
    expect(merged.onChainAccounts.map(wallet => wallet.address.toLowerCase())).toEqual([EVM, OTHER].map(a => a.toLowerCase()))
    expect(merged.manualPositions).toEqual([position('a', 100), { ...position('a', 200), id: 'a-2' }])
    expect(mergeSynced(merged, merged)).toEqual(merged)
    expect(sameSynced(list([OTHER, EVM]), list([EVM, OTHER]))).toBe(true)
  })
})

describe('next sync step', () => {
  const remote = (version: number, settings: SyncedSettings | null) => ({ version, settings })
  const state = (version: number, synced: SyncedSettings) => ({ userId: 'u', version, synced })
  const one = list([EVM])
  const two = list([EVM, OTHER])

  it.each([
    ['first sign-in, empty account, data here', one, remote(0, null), undefined, 'ask-save'],
    ['first sign-in, data in the account, empty here', emptySynced(), remote(1, one), undefined, 'load'],
    ['first sign-in, the same', one, remote(1, one), undefined, 'record'],
    ['first sign-in, different', two, remote(1, one), undefined, 'ask-conflict'],
    ['nothing changed', one, remote(1, one), state(1, one), 'record'],
    ['changed here only', two, remote(1, one), state(1, one), 'push'],
    ['everything removed here', emptySynced(), remote(1, one), state(1, one), 'push'],
    ['changed on the server only', one, remote(2, two), state(1, one), 'load'],
    ['changed on both sides', two, remote(2, list([OTHER])), state(1, one), 'ask-conflict'],
    ['the server went back to an older version', two, remote(1, one), state(3, two), 'ask-conflict'],
  ])('%s', (_, browser, account, last, step) => {
    expect(nextSyncStep(browser, account, last)).toBe(step)
  })
})
