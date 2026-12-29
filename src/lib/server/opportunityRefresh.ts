import { adapters } from '@/adapters/registry'
import { refreshSaved } from '@/adapters/savedRun'
import { redactSecrets } from '@/adapters/serialize'
import type { AdapterId } from '@/adapters/types'
import { isDatabaseConfigured } from './db'
import {
  OPPORTUNITIES_REFRESH_CONCURRENCY, OPPORTUNITIES_REFRESH_INTERVAL_MS, OPPORTUNITIES_REFRESH_STAGGER_MS, OPPORTUNITIES_RETRY_MS,
} from './limits'
import { processState } from './processState'

/**
 * Background refresh of the saved results (ADR 0022): every adapter when the server starts, then about every hour,
 * a few at a time. Started by src/instrumentation.ts. Without a database, nothing runs.
 */

const state = processState('opportunityRefresh', () => ({
  timers: new Map<AdapterId, ReturnType<typeof setTimeout>>(),
  running: 0,
  waiting: [] as (() => void)[],
  started: false,
}))

/** At most OPPORTUNITIES_REFRESH_CONCURRENCY at once. */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (state.running >= OPPORTUNITIES_REFRESH_CONCURRENCY) await new Promise<void>(resolve => state.waiting.push(resolve))
  else state.running++
  try {
    return await run()
  } finally {
    // The turn goes to the next one, if any.
    const next = state.waiting.shift()
    if (next) next()
    else state.running--
  }
}

/** Adapters before those that depend on them. */
function inDependencyOrder(): AdapterId[] {
  const depth = (id: AdapterId): number =>
    Math.max(0, ...(adapters.find(a => a.id === id)?.dependsOn ?? []).map(dependency => depth(dependency) + 1))
  return adapters.map(a => a.id).sort((a, b) => depth(a) - depth(b))
}

function schedule(id: AdapterId, delay: number) {
  const timer = setTimeout(() => void inTurn(async () => {
    let complete = false
    try {
      complete = await refreshSaved(id)
    } catch (error) {
      console.warn(`Opportunities: refresh of ${id} failed: ${redactSecrets((error as Error).message)}`)
    }
    if (!state.started) return
    // ±10 %, so that they don't all come back in the same second.
    const wait = complete ? OPPORTUNITIES_REFRESH_INTERVAL_MS : OPPORTUNITIES_RETRY_MS
    schedule(id, wait * (0.9 + Math.random() * 0.2))
  }), delay)
  timer.unref?.() // never keeps the process alive
  state.timers.set(id, timer)
}

/** Returns false when nothing was started: no database, or already running. */
export function startOpportunityRefresh(): boolean {
  if (!isDatabaseConfigured() || state.started) return false
  state.started = true
  console.info(`Opportunities: saved in the database, refreshed about every ${Math.round(OPPORTUNITIES_REFRESH_INTERVAL_MS / 60_000)} min`)
  inDependencyOrder().forEach((id, i) => schedule(id, i * OPPORTUNITIES_REFRESH_STAGGER_MS))
  return true
}

/** For tests. */
export function stopOpportunityRefresh() {
  state.timers.forEach(clearTimeout)
  state.timers.clear()
  state.started = false
  state.running = 0
  state.waiting.length = 0
}
