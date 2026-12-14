/**
 * Live contract test for every protocol adapter: `npm run test:adapters`.
 * Hits real endpoints and the RPC URLs from .env.local. Read-only.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { adapters, getAdapter } from './registry'
import { runAdapter } from './run'
import { AdapterError, toAdapterError } from './errors'
import { createNodeContext, getChainsWithoutRpcEnv } from './testing/nodeContext'
import { checkDecimalsOnChain, checkResult } from './testing/checks'
import { categoryFromErrorKind, FAILING_CATEGORIES, REPORT_PATH, type AdapterReportRow } from './testing/report'
import type { AdapterId, AdapterResult } from './types'

const ctx = createNodeContext()
const runs = new Map<AdapterId, Promise<AdapterResult>>()

function run(id: AdapterId): Promise<AdapterResult> {
  if (!runs.has(id)) {
    runs.set(id, runAdapter(getAdapter(id), ctx, depId => run(depId).then(r => r.opportunities)))
  }
  return runs.get(id)!
}

async function runWithRetry(id: AdapterId): Promise<AdapterResult> {
  try {
    return await run(id)
  } catch (error) {
    if (toAdapterError(error).kind !== 'transient') throw error
    runs.delete(id) // retry once on timeouts / rate limits
    return run(id)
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
      row.category = row.failures.length ? 'wrong_data' : 'pass'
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
