import { LRUCache } from 'lru-cache'
import { DatabaseUnavailable } from '@/lib/server/db'
import {
  ADAPTER_CACHE_MAX_ENTRIES, DATABASE_RETRY_MS, OPPORTUNITIES_REFRESH_INTERVAL_MS, OPPORTUNITIES_REFRESH_TIMEOUT_MS,
  SHORT_CACHE_TTL_MS,
} from '@/lib/server/limits'
import { loadSaved, storeSaved } from '@/lib/server/opportunityStore'
import { processState } from '@/lib/server/processState'
import { AdapterError } from './errors'
import { keepLastGood, staleInfo, withoutExpired, type SavedResult } from './savedResult'
import type { StaleInfo } from './serialize'
import { runFromSource } from './sourceRun'
import type { AdapterId, AdapterResult, AnyOpportunity } from './types'

/**
 * Saved results (ADR 0022), used when there is a database: memory first, then the database, and the source only when
 * nothing is saved, with `force`, or by the background refresh (src/lib/server/opportunityRefresh.ts). A failure
 * never replaces a good result.
 */

type Entry = {
  saved: SavedResult;
  /** The last refresh got nothing: the result is the one of before. */
  failing?: boolean;
  /** A dependency failed and nothing better exists: kept a few seconds, in memory only. */
  degradedUntil?: number;
  /** Too old to be shown, and logged as such. */
  expired?: boolean;
}

export type ServedResult = { result: AdapterResult; fetchedAt: number; stale?: StaleInfo }

function createState() {
  const memory = new LRUCache<AdapterId, Entry>({ max: ADAPTER_CACHE_MAX_ENTRIES })
  return {
    memory,
    /** fetch(id, { forceRefresh }) shares one refresh between concurrent calls. The value: was it complete? */
    refreshes: new LRUCache<AdapterId, boolean>({ max: ADAPTER_CACHE_MAX_ENTRIES, fetchMethod: id => refresh(id) }),
    /** Results the database doesn't have yet. */
    unsaved: new Set<AdapterId>(),
    saveRetry: undefined as ReturnType<typeof setTimeout> | undefined,
    saves: new Set<Promise<void>>(),
  }
}

const state = processState('savedResults', createState)

/** For tests: forgets what is in memory, as a restart of the server does. */
export function forgetSavedResults() {
  clearTimeout(state.saveRetry)
  Object.assign(state, createState(), { saveRetry: undefined })
}

/** For tests: waits for the writes in progress. */
export async function savesSettled() {
  await Promise.all([...state.saves])
}

/** What is saved and still young enough to be shown, from memory or else the database. */
async function readEntry(id: AdapterId): Promise<Entry | undefined> {
  let entry = state.memory.get(id)
  if (!entry) {
    try {
      const saved = await loadSaved(id)
      entry = state.memory.get(id) // a refresh may have ended meanwhile
      if (!entry && saved) {
        entry = { saved }
        state.memory.set(id, entry)
      }
    } catch (error) {
      if (!(error instanceof DatabaseUnavailable)) console.warn(`Saved result of ${id} not read`, (error as Error).message)
    }
  }
  if (!entry || (entry.degradedUntil && Date.now() > entry.degradedUntil)) return undefined
  const saved = withoutExpired(entry.saved, Date.now())
  if (!saved) {
    if (!entry.expired) {
      console.warn(`Saved result of ${id} is too old to be shown: last read ${new Date(entry.saved.fetchedAt).toISOString()}`)
      state.memory.set(id, { ...entry, expired: true })
    }
    return undefined
  }
  return { ...entry, saved }
}

function serve({ saved, failing }: Entry): ServedResult {
  return { result: saved.result, fetchedAt: saved.fetchedAt, stale: staleInfo(saved, !!failing, Date.now()) }
}

/**
 * The output of a dependency. One that missed its refresh (after a long stop) is read again first, so that what is
 * computed from it is not hours old. A degraded one counts as failed: what depends on it must not be saved.
 */
async function getDependency(id: AdapterId): Promise<AnyOpportunity[]> {
  const entry = await readEntry(id)
  const isRecent = entry && !entry.degradedUntil && Date.now() - entry.saved.fetchedAt < OPPORTUNITIES_REFRESH_INTERVAL_MS * 1.2
  if (!isRecent) {
    try {
      await refreshSaved(id)
    } catch (error) {
      if (!entry) throw error
    }
  }
  const best = await readEntry(id)
  if (!best || best.degradedUntil) throw new Error(`Adapter ${id}: no good result`)
  return best.saved.result.opportunities
}

/** Rejects when `run` has not ended in time. `run` itself is left to end alone: what it gives then is not used. */
async function withDeadline<T>(run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new AdapterError('transient', `No answer within ${OPPORTUNITIES_REFRESH_TIMEOUT_MS / 1000} s`)),
      OPPORTUNITIES_REFRESH_TIMEOUT_MS)
    timer.unref?.()
  })
  try {
    return await Promise.race([run, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** One run from the source, on top of what is saved. Throws, and changes nothing saved, when the source fails. */
async function refresh(id: AdapterId): Promise<boolean> {
  await readEntry(id) // what was saved is in memory before the source can fail
  let fresh: AdapterResult
  let dependencyFailed: boolean
  try {
    ({ result: fresh, dependencyFailed } = await withDeadline(runFromSource(id, getDependency)))
  } catch (error) {
    const entry = state.memory.get(id)
    if (entry) state.memory.set(id, { ...entry, failing: true })
    throw error
  }
  const read = await readEntry(id)
  const previous = read?.degradedUntil ? undefined : read
  if (dependencyFailed) {
    // Computed with a fallback: it never replaces a result that had the real value.
    if (previous) {
      state.memory.set(id, { ...previous, failing: true })
    } else {
      const saved = { result: fresh, fetchedAt: Date.now(), stale: {} }
      state.memory.set(id, { saved, degradedUntil: Date.now() + SHORT_CACHE_TTL_MS })
    }
    return false
  }
  state.memory.set(id, { saved: keepLastGood(previous?.saved, fresh, Date.now()) })
  persist(id)
  return fresh.partialFailures.length === 0
}

/** Writes what is in memory to the database, without making anyone wait. Retried while the database is down. */
function persist(id: AdapterId) {
  const save = async () => {
    const entry = state.memory.get(id)
    if (!entry || entry.degradedUntil) return
    try {
      let { saved } = entry
      // The database may have been unreadable during the run: don't lose what it holds of a failing chain.
      if (saved.result.partialFailures.length > 0) {
        const stored = await loadSaved(id)
        const usable = stored && withoutExpired(stored, saved.fetchedAt)
        if (usable) {
          const merged = keepLastGood(usable, saved.result, saved.fetchedAt)
          saved = { ...merged, stale: { ...saved.stale, ...merged.stale } }
          // Unless a refresh ended meanwhile: its result is newer.
          if (state.memory.get(id) === entry) state.memory.set(id, { ...entry, saved })
        }
      }
      await storeSaved(id, saved)
      state.unsaved.delete(id)
    } catch (error) {
      if (!(error instanceof DatabaseUnavailable)) {
        console.warn(`Result of ${id} not saved`, (error as Error).message)
        return
      }
      state.unsaved.add(id)
      retrySavesLater()
    }
  }
  const saving = save().finally(() => state.saves.delete(saving))
  state.saves.add(saving)
}

function retrySavesLater() {
  if (state.saveRetry) return
  state.saveRetry = setTimeout(() => {
    state.saveRetry = undefined
    state.unsaved.forEach(persist)
  }, DATABASE_RETRY_MS + 100)
  state.saveRetry.unref?.()
}

/** Reads the source and saves. Resolves to false for a partial result, rejects when the source gave nothing. */
export async function refreshSaved(id: AdapterId): Promise<boolean> {
  return await state.refreshes.fetch(id, { forceRefresh: true }) ?? false
}

export async function getSavedResult(id: AdapterId, { force = false }: { force?: boolean } = {}): Promise<ServedResult> {
  if (!force) {
    const entry = await readEntry(id)
    if (entry) return serve(entry)
  }
  try {
    await refreshSaved(id)
  } catch (error) {
    const kept = await readEntry(id)
    if (kept) return serve(kept)
    throw error
  }
  const entry = state.memory.get(id)
  if (!entry) throw new Error(`Adapter ${id}: no result`)
  return serve(entry)
}
