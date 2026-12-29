import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SettingsService from './settingsService'
import { solanaAddress } from './solana'

const EVM = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SOLANA = solanaAddress('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('reads a saved wallet without chainType as EVM', () => {
  localStorage.setItem('settings', JSON.stringify({ onChainAccounts: [{ address: EVM }] }))
  expect(SettingsService.getSettings().onChainAccounts).toEqual([{ address: EVM, chainType: 'evm' }])
})

it('saves and removes both kinds of wallet, case-sensitive for Solana only', () => {
  SettingsService.addWallet(EVM)
  SettingsService.addWallet(EVM.toLowerCase() as `0x${string}`)
  SettingsService.addWallet(SOLANA)
  SettingsService.addWallet(SOLANA)
  expect(SettingsService.getSettings().onChainAccounts).toEqual([
    { address: EVM, chainType: 'evm' },
    { address: SOLANA, chainType: 'solana' },
  ])
  expect(SettingsService.hasWallet(SOLANA.toLowerCase())).toBe(false)
  SettingsService.removeWallet(SOLANA.toLowerCase())
  expect(SettingsService.countSources()).toBe(2)
  SettingsService.removeWallet(SOLANA)
  SettingsService.removeWallet(EVM.toLowerCase())
  expect(SettingsService.countSources()).toBe(0)
})
