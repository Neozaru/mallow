import { OPPORTUNITIES_MAX_AGE_MS, OPPORTUNITIES_STALE_AFTER_MS } from '@/lib/server/limits'
import { AdapterError } from './errors'
import type { StaleInfo } from './serialize'
import type { AdapterResult, PartialFailure } from './types'

/**
 * The last good result of an adapter (ADR 0022). Pure functions: what a new run keeps of it, and when it is too old.
 *
 * `result.partialFailures` only holds what there is no data for. A chain that failed but was read before keeps its
 * opportunities, and is listed in `stale` with the time they were read.
 */
export type SavedResult = {
  result: AdapterResult;
  /** When the source last answered. */
  fetchedAt: number;
  /** Chain id (`*`: a failure that names no chain) → when its opportunities were read. */
  stale: Record<string, number>;
}

const ALL = '*'
const keyOf = ({ chainId }: PartialFailure) => chainId === undefined ? ALL : String(chainId)
const isOn = (key: string, chainId: number | string) => key === ALL || key === String(chainId)

/**
 * A new result on top of the saved one: a chain that failed keeps what was read before, so that a partial result never
 * drops opportunities without saying so.
 */
export function keepLastGood(previous: SavedResult | undefined, fresh: AdapterResult, now: number): SavedResult {
  const stale: Record<string, number> = {}
  const partialFailures: PartialFailure[] = []
  for (const failure of fresh.partialFailures) {
    // Covered: the saved result had no hole there.
    const covered = previous && !previous.result.partialFailures.some(
      hole => hole.chainId === undefined || hole.chainId === failure.chainId)
    if (covered) {
      const key = keyOf(failure)
      stale[key] = previous.stale[key] ?? previous.fetchedAt
    } else {
      partialFailures.push(failure)
    }
  }
  // Also what was read of a chain that stays a hole: better than nothing.
  const freshIds = new Set(fresh.opportunities.map(o => o.id))
  const kept = previous?.result.opportunities.filter(o =>
    !freshIds.has(o.id) && fresh.partialFailures.some(failure => isOn(keyOf(failure), o.chainId))) ?? []
  return { result: { opportunities: [...fresh.opportunities, ...kept], partialFailures }, fetchedAt: now, stale }
}

/** What is left of a saved result `now`: nothing when too old, and without the chains that are too old. */
export function withoutExpired(saved: SavedResult, now: number): SavedResult | undefined {
  if (now - saved.fetchedAt > OPPORTUNITIES_MAX_AGE_MS) return undefined
  const expired = Object.keys(saved.stale).filter(key => now - saved.stale[key] > OPPORTUNITIES_MAX_AGE_MS)
  if (expired.length === 0) return saved
  return {
    fetchedAt: saved.fetchedAt,
    stale: Object.fromEntries(Object.entries(saved.stale).filter(([key]) => !expired.includes(key))),
    result: {
      opportunities: saved.result.opportunities.filter(o => !expired.some(key => isOn(key, o.chainId))),
      partialFailures: [
        ...saved.result.partialFailures,
        ...expired.map(key => ({
          chainId: key === ALL ? undefined : Number(key),
          error: new AdapterError('transient', 'The source has not answered for too long'),
        })),
      ],
    },
  }
}

/**
 * What to say about the age of a served result. `failing`: the last refresh got nothing.
 * Nothing to say: undefined.
 */
export function staleInfo({ fetchedAt, stale }: SavedResult, failing: boolean, now: number): StaleInfo | undefined {
  const keys = Object.keys(stale)
  const since = Math.min(fetchedAt, ...Object.values(stale))
  if (failing || now - fetchedAt > OPPORTUNITIES_STALE_AFTER_MS || keys.includes(ALL)) return { since }
  return keys.length > 0 ? { since, chainIds: keys.map(Number) } : undefined
}
