/**
 * The part of the settings an account keeps (ADR 0021): wallets and manual positions, **never the exchange API keys**.
 * Shared by the browser and the account routes: pure functions, no React, no storage.
 */
import { isSolanaAddress } from './solana'
import type { OnChainAccount } from './settingsService'
import { isEvmAddress } from './walletAddress'

export const MAX_WALLETS = 100
export const MAX_MANUAL_POSITIONS = 100
const MAX_TEXT = 200

/** A manual position as JSON: `balance` is a bigint in the app. */
export type SyncedPosition = {
  id: string;
  symbol: string;
  poolName: string;
  type: 'manual';
  apy: number; // decimal fraction
  balanceUsd: number;
  balanceUnderlying: number;
  balance: string;
  formattedBalance: string;
}

export type SyncedSettings = { onChainAccounts: OnChainAccount[]; manualPositions: SyncedPosition[] }

export const emptySynced = (): SyncedSettings => ({ onChainAccounts: [], manualPositions: [] })

/** Picks the synced fields, and only them, from the browser's settings. */
export function toSynced(settings: { onChainAccounts: OnChainAccount[]; manualPositions: unknown[] }): SyncedSettings {
  return {
    onChainAccounts: settings.onChainAccounts.map(({ address, chainType }) => ({ address, chainType }) as OnChainAccount),
    manualPositions: (settings.manualPositions as Record<string, unknown>[]).map(position => ({
      id: String(position.id),
      symbol: String(position.symbol),
      poolName: String(position.poolName),
      type: 'manual' as const,
      apy: Number(position.apy),
      balanceUsd: Number(position.balanceUsd),
      balanceUnderlying: Number(position.balanceUnderlying),
      balance: String(position.balance),
      formattedBalance: String(position.formattedBalance),
    })),
  }
}

const hasExactKeys = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => key in value)

const isText = (value: unknown) => typeof value === 'string' && value.length <= MAX_TEXT

const isAccount = (value: unknown) => hasExactKeys(value, ['address', 'chainType'])
  && (value.chainType === 'evm' ? isEvmAddress(value.address) : value.chainType === 'solana' && isSolanaAddress(value.address))

const POSITION_KEYS = ['id', 'symbol', 'poolName', 'type', 'apy', 'balanceUsd', 'balanceUnderlying', 'balance', 'formattedBalance']

const isPosition = (value: unknown) => hasExactKeys(value, POSITION_KEYS)
  && value.type === 'manual'
  && [value.id, value.symbol, value.poolName, value.formattedBalance].every(isText)
  && [value.apy, value.balanceUsd, value.balanceUnderlying].every(number => Number.isFinite(number))
  && typeof value.balance === 'string' && /^-?\d{1,80}$/.test(value.balance)

/** What the server accepts: exactly these fields. Anything else (API keys included) is refused. */
export function isSyncedSettings(value: unknown): value is SyncedSettings {
  if (!hasExactKeys(value, ['onChainAccounts', 'manualPositions'])) return false
  const { onChainAccounts, manualPositions } = value
  return Array.isArray(onChainAccounts) && onChainAccounts.length <= MAX_WALLETS && onChainAccounts.every(isAccount)
    && Array.isArray(manualPositions) && manualPositions.length <= MAX_MANUAL_POSITIONS && manualPositions.every(isPosition)
}

/** EVM addresses ignore case, Solana ones don't. */
const walletKey = (address: string) => isEvmAddress(address) ? address.toLowerCase() : address
const positionKey = (position: SyncedPosition) => JSON.stringify(POSITION_KEYS.map(key => position[key as keyof SyncedPosition]))

/** Same wallets and positions, in any order. */
export function sameSynced(a: SyncedSettings, b: SyncedSettings): boolean {
  const key = ({ onChainAccounts, manualPositions }: SyncedSettings) => JSON.stringify([
    onChainAccounts.map(({ address }) => walletKey(address)).sort(),
    manualPositions.map(positionKey).sort(),
  ])
  return key(a) === key(b)
}

export const isEmptySynced = ({ onChainAccounts, manualPositions }: SyncedSettings) =>
  onChainAccounts.length === 0 && manualPositions.length === 0

/** Keeps everything. Two different manual positions with the same id are both kept: the browser's gets a new id. */
export function mergeSynced(account: SyncedSettings, browser: SyncedSettings): SyncedSettings {
  const wallets = new Map([...account.onChainAccounts, ...browser.onChainAccounts].map(wallet => [walletKey(wallet.address), wallet]))
  const positions = [...account.manualPositions]
  const known = new Set(positions.map(positionKey))
  for (const position of browser.manualPositions) {
    if (known.has(positionKey(position))) continue
    let { id } = position
    for (let i = 2; positions.some(other => other.id === id); i++) id = `${position.id}-${i}`
    positions.push({ ...position, id })
    known.add(positionKey(position))
  }
  return { onChainAccounts: [...wallets.values()], manualPositions: positions }
}

/** What the account holds. `version` 0: nothing was ever saved. */
export type RemoteSettings = { version: number; settings: SyncedSettings | null }

/** What the browser and the account last agreed on. */
export type SyncState = { userId: string; version: number; synced: SyncedSettings }

export type SyncStep =
  | 'none' // nothing to do
  | 'record' // both hold the same: remember it
  | 'load' // the account's list replaces the browser's
  | 'push' // the browser's list goes to the account
  | 'ask-save' // first sign-in: the account is empty
  | 'ask-conflict' // two different lists: the user chooses

/** `state`: undefined at a first sign-in in this browser. Never loses a list without asking. */
export function nextSyncStep(browser: SyncedSettings, remote: RemoteSettings, state?: SyncState): SyncStep {
  const account = remote.settings ?? emptySynced()
  if (sameSynced(browser, account)) return 'record'
  if (state) {
    const isUnchanged = sameSynced(browser, state.synced)
    if (remote.version === state.version) return isUnchanged ? 'none' : 'push'
    // An older version on the server (restored from a backup) never replaces the browser's list by itself.
    return isUnchanged && remote.version > state.version ? 'load' : 'ask-conflict'
  }
  if (isEmptySynced(browser)) return 'load'
  return isEmptySynced(account) ? 'ask-save' : 'ask-conflict'
}
