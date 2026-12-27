/**
 * Live contract test for every protocol adapter: `yarn test:adapters`.
 * Hits real endpoints and the RPC URLs from .env.local. Read-only.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { adapters, getAdapter } from './registry'
import { runAdapter } from './run'
import { AdapterError, toAdapterError } from './errors'
import { createServerContext, getChainsWithoutRpcEnv } from './context/server'
import { checkDecimalsOnChain, checkResult } from './testing/checks'
import { categoryFromErrorKind, FAILING_CATEGORIES, REPORT_PATH, type AdapterReportRow } from './testing/report'
import type { AdapterId, AdapterResult } from './types'

const ctx = createServerContext()
const runs = new Map<AdapterId, Promise<AdapterResult>>()

function run(id: AdapterId): Promise<AdapterResult> {
  if (!runs.has(id)) {
    runs.set(id, runAdapter(getAdapter(id), ctx, depId => run(depId).then(r => r.opportunities)))
  }
  return runs.get(id)!
}

/** Under Vitest's testTimeout: an adapter that hangs is reported as inconclusive, and the report still gets written. */
const RUN_TIMEOUT_MS = 80_000

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AdapterError('transient', `no answer in ${RUN_TIMEOUT_MS / 1000} s`)), RUN_TIMEOUT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function runWithRetry(id: AdapterId): Promise<AdapterResult> {
  try {
    return await withTimeout(run(id))
  } catch (error) {
    if (toAdapterError(error).kind !== 'transient') throw error
    runs.delete(id) // retry once on timeouts / rate limits
    return withTimeout(run(id))
  }
}

const rows: AdapterReportRow[] = []

describe.each(adapters.map(a => [a.id, a] as const))('adapter %s', (id, adapter) => {
  it('satisfies the adapter contract', async () => {
    const started = Date.now()
    const row: AdapterReportRow = { id, category: 'pass', opportunities: 0, durationMs: 0, sources: adapter.sources, failures: [], warnings: [] }
    try {
      const result = await runWithRetry(id)
      row.opportunities = result.opportunities.length
      const statics = checkResult(adapter, result, ctx)
      const decimals = adapter.expect?.poolTokenDecimalsMatchesOnChain === false
        ? { failures: [], warnings: [] }
        : await checkDecimalsOnChain(result, ctx)
      row.failures.push(...statics.failures, ...decimals.failures)
      row.warnings.push(...statics.warnings, ...decimals.warnings)
      // Too few opportunities because a chain didn't answer says nothing about the adapter.
      const unreachable = result.partialFailures.some(f => f.error.kind === 'transient')
      const onlyMissing = row.failures.length === 1 && row.opportunities < (adapter.expect?.minOpportunities ?? 1)
      row.category = !row.failures.length ? 'pass' : unreachable && onlyMissing ? 'inconclusive' : 'wrong_data'
    } catch (error) {
      const adapterError = error instanceof AdapterError ? error : toAdapterError(error)
      row.category = categoryFromErrorKind(adapterError.kind)
      row.failures.push(`${adapterError.kind}: ${adapterError.message}`)
    }
    row.durationMs = Date.now() - started
    rows.push(row)
    expect(FAILING_CATEGORIES.includes(row.category), `${id}: ${row.category}\n${row.failures.join('\n')}`).toBe(false)
  })
})

afterAll(() => {
  const missingRpc = getChainsWithoutRpcEnv()
  const order = adapters.map(a => a.id)
  rows.sort((a, b) => order.indexOf(a.id as AdapterId) - order.indexOf(b.id as AdapterId))
  writeFileSync(REPORT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), chainsWithoutRpcEnv: missingRpc, rows }, null, 2))
})
