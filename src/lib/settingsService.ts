"use client";

import type { SyncedSettings } from './accountSettings'
import { isSolanaAddress } from './solana'
import { sameAddress } from './walletAddress'

// Define the structure of the settings
interface ApiKeys {
  coinbaseKeyName: string;
  coinbaseApiSecret: string;
  krakenApiKey: string;
  krakenApiSecret: string;
  binanceApiKey: string;
  binanceApiSecret: string;
  bitstampApiKey: string;
  bitstampApiSecret: string;
  okxApiKey: string;
  okxApiSecret: string;
  okxApiPassphrase: string;
}

export type OnChainAccount =
  | { chainType: 'evm'; address: EvmAddressInternal }
  | { chainType: 'solana'; address: SolanaAddress }

export interface Settings {
  apiKeys: ApiKeys;
  onChainAccounts: OnChainAccount[];
  manualPositions: YieldPositionManual[];
}

/** Also the react-query key of the exchange's balances (useExchangeBalances). */
export type ExchangeId = 'coinbase' | 'binance' | 'kraken' | 'bitstamp' | 'okx'

export type Exchange = {
  id: ExchangeId;
  name: string;
  fields: { key: keyof ApiKeys; label: string; multiline?: boolean }[];
}

export const EXCHANGES: Exchange[] = [
  { id: 'coinbase', name: 'Coinbase', fields: [
    { key: 'coinbaseKeyName', label: 'Coinbase Key Name' },
    { key: 'coinbaseApiSecret', label: 'Coinbase API Secret', multiline: true },
  ] },
  { id: 'binance', name: 'Binance', fields: [
    { key: 'binanceApiKey', label: 'Binance API Key' },
    { key: 'binanceApiSecret', label: 'Binance API Secret' },
  ] },
  { id: 'kraken', name: 'Kraken', fields: [
    { key: 'krakenApiKey', label: 'Kraken API Key' },
    { key: 'krakenApiSecret', label: 'Kraken API Secret' },
  ] },
  { id: 'bitstamp', name: 'Bitstamp', fields: [
    { key: 'bitstampApiKey', label: 'Bitstamp API Key' },
    { key: 'bitstampApiSecret', label: 'Bitstamp API Secret' },
  ] },
  { id: 'okx', name: 'OKX EEA', fields: [
    { key: 'okxApiKey', label: 'OKX EEA API Key' },
    { key: 'okxApiSecret', label: 'OKX EEA API Secret' },
    { key: 'okxApiPassphrase', label: 'OKX EEA API Passphrase' },
  ] },
]

// Define the key name for localStorage
const SETTINGS_KEY = 'settings';

/** Fired on `window` after every change of the saved settings: the account sync listens to it (ADR 0021). */
export const SETTINGS_EVENT = 'mallow:settings'

const emptyApiKeys = (): ApiKeys => ({
  coinbaseKeyName: '',
  coinbaseApiSecret: '',
  krakenApiKey: '',
  krakenApiSecret: '',
  binanceApiKey: '',
  binanceApiSecret: '',
  bitstampApiKey: '',
  bitstampApiSecret: '',
  okxApiKey: '',
  okxApiSecret: '',
  okxApiPassphrase: '',
})

/** Enough to refuse a JSON file that isn't an export, which would break the page. */
const isSettings = (value: unknown): value is Settings => {
  if (typeof value !== 'object' || value === null) return false
  const { apiKeys, onChainAccounts, manualPositions } = value as Partial<Settings>
  return [apiKeys, onChainAccounts, manualPositions].some(part => part !== undefined)
    && (apiKeys === undefined || (typeof apiKeys === 'object' && apiKeys !== null))
    && [onChainAccounts, manualPositions].every(list => list === undefined || Array.isArray(list))
}

/** A manual position's `balance` is a bigint, which JSON has no type for: written as a string. */
const toJson = (settings: Settings, indent?: number) =>
  JSON.stringify(settings, (_, v) => typeof v === 'bigint' ? v.toString() : v, indent)

// Create a settings service to abstract localStorage access
class SettingsService {
  // Helper method to get settings from localStorage
  private static getSettingsFromLocalStorage(): Settings | null {
    const settingsString = localStorage.getItem(SETTINGS_KEY)
    if (settingsString) {
      return JSON.parse(settingsString) as Settings;
    }
    return null;
  }

  // Helper method to save settings to localStorage
  private static saveSettingsToLocalStorage(settings: Settings): void {
    localStorage.setItem(SETTINGS_KEY, toJson(settings));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(SETTINGS_EVENT))
  }

  /** False in a browser that never saved anything, or whose storage was cleared. */
  static hasSaved(): boolean {
    return localStorage.getItem(SETTINGS_KEY) !== null
  }

  /** Replaces the wallets and manual positions, never the exchange keys. */
  static replacePortfolio({ onChainAccounts, manualPositions }: SyncedSettings): void {
    this.updateSettings({
      onChainAccounts,
      manualPositions: manualPositions.map(position => ({ ...position, balance: BigInt(position.balance) })),
    })
  }

  // Method to get all settings
  static getSettings(): Settings {
    const settings = this.getSettingsFromLocalStorage();
    // Older data may lack some parts.
    return {
      ...settings,
      apiKeys: { ...emptyApiKeys(), ...settings?.apiKeys },
      // No chainType = EVM.
      onChainAccounts: (settings?.onChainAccounts ?? []).map(account => account.chainType ? account : { ...account as { address: EvmAddressInternal }, chainType: 'evm' as const }),
      manualPositions: settings?.manualPositions ?? [],
    };
  }

  private static updateSettings(settings: Partial<Settings>): void {
    this.saveSettingsToLocalStorage({
      ...this.getSettings(),
      ...settings
    })
  }

  /** At least one key of this exchange is saved. */
  static hasExchange(id: ExchangeId, settings = this.getSettings()): boolean {
    return !!EXCHANGES.find(exchange => exchange.id === id)?.fields.some(({ key }) => !!settings.apiKeys[key])
  }

  /** Number of wallets, exchanges and manual positions: 0 means there is no portfolio yet. */
  static countSources(settings = this.getSettings()): number {
    return settings.onChainAccounts.length
      + EXCHANGES.filter(({ id }) => this.hasExchange(id, settings)).length
      + settings.manualPositions.length
  }

  static hasWallet(address: string, settings = this.getSettings()): boolean {
    return settings.onChainAccounts.some(account => sameAddress(account.address, address))
  }

  static addWallet(address: WalletAddress): void {
    const settings = this.getSettings()
    if (this.hasWallet(address, settings)) return
    const account: OnChainAccount = isSolanaAddress(address) ? { address, chainType: 'solana' } : { address, chainType: 'evm' }
    this.updateSettings({ onChainAccounts: [...settings.onChainAccounts, account] })
  }

  static removeWallet(address: string): void {
    this.updateSettings({
      onChainAccounts: this.getSettings().onChainAccounts.filter(account => !sameAddress(account.address, address))
    })
  }

  /** Adds the exchange, or replaces its keys. */
  static setExchangeKeys(keys: Partial<ApiKeys>): void {
    this.updateSettings({ apiKeys: { ...this.getSettings().apiKeys, ...keys } })
  }

  static removeExchange(id: ExchangeId): void {
    const fields = EXCHANGES.find(exchange => exchange.id === id)?.fields ?? []
    this.setExchangeKeys(Object.fromEntries(fields.map(({ key }) => [key, ''])))
  }

  /** `apy` is a decimal fraction (0.05 = 5 %). */
  static addManualPosition({ name, usd, apy }: { name: string; usd: number; apy: number }): void {
    const { manualPositions } = this.getSettings()
    let index = manualPositions.length
    while (manualPositions.some(position => position.id === `manual-${name}-${index}`)) index++
    this.updateSettings({
      manualPositions: [...manualPositions, {
        id: `manual-${name}-${index}`,
        symbol: name,
        poolName: name,
        balanceUnderlying: usd,
        balanceUsd: usd,
        balance: BigInt(Math.trunc(usd)), // whole dollars: a bigint has no decimals, and nothing reads it
        formattedBalance: `${usd}`,
        type: 'manual' as const,
        apy
      }]
    })
  }

  static removeManualPosition(id: string): void {
    this.updateSettings({ manualPositions: this.getSettings().manualPositions.filter(position => position.id !== id) })
  }

  static async downloadSettingsToFile(settings = this.getSettings()): Promise<void> {
    const date = new Date().toISOString().split('T')[0]
    const fileName = `mallow-pro-settings-${date}.json`

    const blob = new Blob([toJson(settings, 2)], {
      type: 'application/json',
    })

    const url = URL.createObjectURL(blob)

    // Create a hidden anchor tag (cleanly in memory)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.style.display = 'none'

    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)

    URL.revokeObjectURL(url)
  }

  static async loadSettingsFromFile(file: File | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!file) {
        return reject('No input file given.')
      }
      const reader = new FileReader()

      reader.onload = (event) => {
        try {
          const text = event.target?.result as string
          const parsed = JSON.parse(text)
          if (!isSettings(parsed)) {
            throw new Error('Not a mallow export.')
          }
          this.saveSettingsToLocalStorage(parsed)
          resolve()
        } catch (error) {
          reject(error)
        }
      }

      reader.onerror = () => reject(reader.error)
      reader.readAsText(file)
    })
  }
}

export default SettingsService;
