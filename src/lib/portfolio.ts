import type { OnChainAccount, Settings } from './settingsService'
import { isSolanaAddress } from './solana'
import { isWalletAddress } from './walletAddress'

/**
 * The part of the settings that is saved on the server (ADR 0024): wallets and manual positions, never the exchange
 * API keys. Used by the browser and by `/api/portfolio`, so that both agree on the format.
 */
export type Portfolio = Pick<Settings, 'onChainAccounts' | 'manualPositions'>

/** Header of the secret id of a portfolio. Never in a URL or a log. */
export const PORTFOLIO_ID_HEADER = 'x-mallow-portfolio-id'

/** GET, and a PUT refused with 409: what the server holds (null: nothing). Its version grows with each write. */
export type PortfolioResponse = { portfolio: (Portfolio & { version: number }) | null }
/** A PUT that was written. Version 0: the portfolio was empty, nothing is kept. */
export type PortfolioSaved = { version: number }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
// PostgreSQL can't store a NUL character.
const isText = (value: unknown) => typeof value === 'string' && !value.includes('\u0000')
const isNumber = (value: unknown) => value === null || Number.isFinite(value)

/** Every field a saved manual position may have (YieldPositionManual). */
const MANUAL_POSITION_FIELDS: Record<string, (value: unknown) => boolean> = {
  id: isText,
  symbol: isText,
  poolName: isText,
  apy: isNumber,
  type: value => value === 'manual',
  balance: isText, // a bigint, as a string
  balanceUnderlying: isNumber,
  balanceUsd: isNumber,
  formattedBalance: isText,
  isSpot: value => typeof value === 'boolean',
  metadata: value => isRecord(value) && Object.keys(value).every(key => key === 'link') && isText(value.link),
}

const list = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : []

/**
 * Only what the format has, always in the same order (so that two portfolios compare as strings). Anything else is left
 * out: an unknown field, a wrong type, an entry without an address or an id.
 */
export function portfolioOf(value: unknown): Portfolio {
  const { onChainAccounts, manualPositions } = isRecord(value) ? value : {} as Record<string, unknown>
  return {
    onChainAccounts: list(onChainAccounts).flatMap(({ address }): OnChainAccount[] => {
      if (!isWalletAddress(address)) return []
      return [isSolanaAddress(address) ? { address, chainType: 'solana' } : { address, chainType: 'evm' }]
    }),
    manualPositions: list(manualPositions)
      .filter(position => isText(position.id))
      .map(position => Object.fromEntries(Object.entries(MANUAL_POSITION_FIELDS)
        .filter(([key, isValid]) => isValid(position[key]))
        .map(([key]) => [key, position[key]])) as unknown as YieldPositionManual),
  }
}

export const isEmptyPortfolio = ({ onChainAccounts, manualPositions }: Portfolio) =>
  onChainAccounts.length === 0 && manualPositions.length === 0
