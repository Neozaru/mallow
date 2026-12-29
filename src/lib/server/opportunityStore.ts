import { parseAdapterResult, serializeAdapterResult } from '@/adapters/serialize'
import type { SavedResult } from '@/adapters/savedResult'
import type { AdapterId, AnyOpportunity, Opportunity, SolanaOpportunity } from '@/adapters/types'
import mallowConfig from '@/mallow.config'
import { queryDatabase } from './db'

/** The saved results in the database: one row per adapter (ADR 0022). */

/**
 * Raise it when a saved result of the version before would be read wrongly (a field changes meaning or unit): rows of
 * another format are ignored and fetched again. A new required field needs no raise: rows without it are ignored.
 */
export const SAVED_FORMAT = 1

type Check = (value: unknown) => boolean
const isString: Check = value => typeof value === 'string'
const isNumber: Check = value => Number.isFinite(value)
const optional = (check: Check): Check => value => value === undefined || check(value)

// The type check fails here when a field is added to an opportunity: decide what an older row without it means.
const FIELDS: Record<keyof Opportunity | keyof SolanaOpportunity, Check> = {
  id: isString,
  symbol: isString,
  poolName: isString,
  apy: isNumber,
  platform: isString,
  type: isString,
  chainId: value => isNumber(value) || value === 'solana',
  poolTokenAddress: isString,
  poolAddress: isString,
  rateToPrincipal: isNumber,
  poolTokenDecimals: isNumber,
  lpSharePrice: optional(value => typeof value === 'bigint'),
  expiry: optional(value => value instanceof Date),
  metadata: optional(value => typeof value === 'object' && value !== null),
  isSpot: optional(value => typeof value === 'boolean'),
}

const isOpportunity = (value: unknown) => typeof value === 'object' && value !== null
  && Object.entries(FIELDS).every(([field, check]) => check((value as Record<string, unknown>)[field]))

/** A chain that was turned off since the row was written is left out. */
const isEnabled = ({ chainId }: AnyOpportunity) => chainId === 'solana' || mallowConfig.enabledChains.some(c => c.id === chainId)

type Row = { format: number; result: string; stale: unknown }

/** A row written by another version of the app, or damaged: ignored, never an error. */
function parseRow({ format, result, stale }: Row): SavedResult | undefined {
  if (format !== SAVED_FORMAT) return undefined
  try {
    const { fetchedAt, opportunities, partialFailures } = parseAdapterResult(result)
    if (!isNumber(fetchedAt) || !Array.isArray(opportunities) || !opportunities.every(isOpportunity)) return undefined
    if (typeof stale !== 'object' || !stale || !Object.values(stale).every(isNumber)) return undefined
    return {
      result: { opportunities: opportunities.filter(isEnabled), partialFailures },
      fetchedAt,
      stale: stale as Record<string, number>,
    }
  } catch {
    return undefined
  }
}

export async function loadSaved(id: AdapterId): Promise<SavedResult | undefined> {
  const [row] = await queryDatabase<Row>(
    'SELECT format, result::text AS result, stale FROM opportunity_results WHERE adapter_id = $1', [id])
  return row && parseRow(row)
}

/** Never replaces a newer row. */
export async function storeSaved(id: AdapterId, { result, fetchedAt, stale }: SavedResult): Promise<void> {
  await queryDatabase(
    `INSERT INTO opportunity_results (adapter_id, format, fetched_at, result, stale) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (adapter_id) DO UPDATE SET format = excluded.format, fetched_at = excluded.fetched_at,
       result = excluded.result, stale = excluded.stale
     WHERE opportunity_results.fetched_at <= excluded.fetched_at`,
    [id, SAVED_FORMAT, new Date(fetchedAt), serializeAdapterResult(result, fetchedAt), JSON.stringify(stale)])
}
