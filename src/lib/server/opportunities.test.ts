import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdapterId, AdapterResult, Opportunity } from '@/adapters/types'

/**
 * Saved opportunities (ADR 0022). The tests of a real PostgreSQL run when TEST_DATABASE_URL points to one (CI does), in a
 * schema of their own that they drop at the end. Adapters are fake: `sources[id]` is what the source of `id` answers.
 */

const sources: Record<string, () => Promise<AdapterResult>> = {}
const reads: Record<string, number> = {}

vi.mock('@/adapters/run', () => ({
  runAdapter: async (adapter: { id: string; dependsOn?: string[] }, _base: unknown, getDep: (id: string) => Promise<unknown>) => {
    reads[adapter.id] = (reads[adapter.id] ?? 0) + 1
    await Promise.all((adapter.dependsOn ?? []).map(id => getDep(id).catch(() => {}))) // as runAdapter: fallback
    return sources[adapter.id]()
  },
}))
vi.mock('@/adapters/registry', () => {
  const adapters = [{ id: 'a', sources: [] }, { id: 'dependent', sources: [], dependsOn: ['a'] }]
  return { adapters, getAdapter: (id: string) => adapters.find(a => a.id === id) }
})
vi.mock('@/adapters/context/server', () => ({ createServerContext: () => ({}) }))

import { keepLastGood, staleInfo, withoutExpired, type SavedResult } from '@/adapters/savedResult'
import { forgetSavedResults, savesSettled } from '@/adapters/savedRun'
import { AdapterError } from '@/adapters/errors'
import { clearAdapterCache, runAdapterOnServer } from '@/adapters/serverRun'
import { closeDatabase, queryDatabase } from './db'
import { MIGRATIONS, migrate } from './db/migrations'
import {
  DATABASE_RETRY_MS, OPPORTUNITIES_MAX_AGE_MS, OPPORTUNITIES_REFRESH_INTERVAL_MS, OPPORTUNITIES_REFRESH_TIMEOUT_MS,
  OPPORTUNITIES_STALE_AFTER_MS, SHORT_CACHE_TTL_MS,
} from './limits'
import { startOpportunityRefresh } from './opportunityRefresh'
import { SAVED_FORMAT } from './opportunityStore'

const A = 'a' as AdapterId
const HOUR = 3_600_000

const opportunity = (id: string, chainId = 1, apy = 0.05): Opportunity => ({
  id, chainId, apy, symbol: 'USDC', poolName: id, platform: 'aave', type: 'onchain',
  poolTokenAddress: '0x0000000000000000000000000000000000000001',
  poolAddress: '0x0000000000000000000000000000000000000001',
  rateToPrincipal: 1.1, poolTokenDecimals: 6,
  lpSharePrice: BigInt('1100000'), expiry: new Date('2030-01-01T00:00:00.000Z'),
})
const ok = (...opportunities: Opportunity[]): AdapterResult => ({ opportunities, partialFailures: [] })
const partial = (chainId: number, ...opportunities: Opportunity[]): AdapterResult =>
  ({ opportunities, partialFailures: [{ chainId, error: new AdapterError('transient', 'RPC down') }] })
const answers = (result: AdapterResult) => () => Promise.resolve(result)
const fails = () => Promise.reject(new AdapterError('transient', 'source down'))
const ids = (result: AdapterResult) => result.opportunities.map(o => o.id)

function reset() {
  for (const key of Object.keys(reads)) delete reads[key]
  for (const key of Object.keys(sources)) delete sources[key]
  forgetSavedResults()
  clearAdapterCache()
}

describe('what a new result keeps of the saved one', () => {
  const saved = (result: AdapterResult, fetchedAt = 1000, stale: Record<string, number> = {}): SavedResult =>
    ({ result, fetchedAt, stale })

  it('keeps the opportunities of a chain that failed, and says since when', () => {
    const next = keepLastGood(saved(ok(opportunity('eth'), opportunity('arb', 42161))), partial(42161, opportunity('eth', 1, 0.06)), 2000)
    expect(ids(next.result)).toEqual(['eth', 'arb'])
    expect(next.result.opportunities[0].apy).toBe(0.06)
    expect(next.result.partialFailures).toEqual([])
    expect(next.stale).toEqual({ 42161: 1000 })
    expect(staleInfo(next, false, 2000)).toEqual({ since: 1000, chainIds: [42161] })
    // Failing again: still dated from the last good read. Back: nothing old left.
    expect(keepLastGood(next, partial(42161, opportunity('eth')), 3000).stale).toEqual({ 42161: 1000 })
    const back = keepLastGood(next, ok(opportunity('eth'), opportunity('arb', 42161)), 4000)
    expect(back.stale).toEqual({})
    expect(staleInfo(back, false, 4000)).toBeUndefined()
  })

  it('reports a chain that was never read as missing', () => {
    const first = keepLastGood(undefined, partial(42161, opportunity('eth')), 1000)
    expect(first.result.partialFailures).toHaveLength(1)
    const second = keepLastGood(first, partial(42161, opportunity('eth')), 2000)
    expect(second.result.partialFailures).toHaveLength(1)
    expect(second.stale).toEqual({})
  })

  it('no longer shows what is too old', () => {
    const old = saved(ok(opportunity('eth'), opportunity('arb', 42161)), OPPORTUNITIES_MAX_AGE_MS, { 42161: 0 })
    expect(withoutExpired(old, OPPORTUNITIES_MAX_AGE_MS)).toBe(old)
    const later = withoutExpired(old, OPPORTUNITIES_MAX_AGE_MS + 1)!
    expect(ids(later.result)).toEqual(['eth'])
    expect(later.result.partialFailures.map(f => f.chainId)).toEqual([42161])
    expect(withoutExpired(old, 2 * OPPORTUNITIES_MAX_AGE_MS + 1)).toBeUndefined()
  })

  it('says it is old when the refresh failed, or has not happened for too long', () => {
    const result = saved(ok(opportunity('eth')))
    expect(staleInfo(result, false, 1000 + OPPORTUNITIES_STALE_AFTER_MS)).toBeUndefined()
    expect(staleInfo(result, false, 1001 + OPPORTUNITIES_STALE_AFTER_MS)).toEqual({ since: 1000 })
    expect(staleInfo(result, true, 1001)).toEqual({ since: 1000 })
  })
})

describe('no database', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', '')
    reset()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('works from memory as before, and starts no refresh', async () => {
    sources.a = answers(ok(opportunity('eth')))
    await runAdapterOnServer(A)
    await runAdapterOnServer(A)
    expect(reads.a).toBe(1)
    sources.a = fails
    await expect(runAdapterOnServer(A, { force: true })).rejects.toThrow('source down')
    expect(startOpportunityRefresh()).toBe(false)
    expect(reads.a).toBe(2)
  })
})

describe('a database that does not answer', () => {
  beforeEach(async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://mallow:secret@127.0.0.1:1/mallow') // nothing listens on port 1
    reset()
    await closeDatabase()
  })
  afterEach(async () => {
    await savesSettled()
    forgetSavedResults()
    await closeDatabase()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('gives up on a source that never answers, and reads it again the next time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sources.a = () => new Promise(() => {})
    const hung = expect(runAdapterOnServer(A)).rejects.toThrow('No answer within')
    await vi.waitFor(() => expect(reads.a).toBe(1))
    await vi.advanceTimersByTimeAsync(OPPORTUNITIES_REFRESH_TIMEOUT_MS + 1)
    await hung
    vi.useRealTimers()
    sources.a = answers(ok(opportunity('eth')))
    expect(ids((await runAdapterOnServer(A)).result)).toEqual(['eth'])
  })

  it('serves from memory, keeps the last good result, and logs one line without the password', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    sources.a = answers(ok(opportunity('eth')))
    expect(ids((await runAdapterOnServer(A)).result)).toEqual(['eth'])
    expect(ids((await runAdapterOnServer(A)).result)).toEqual(['eth'])
    expect(reads.a).toBe(1)
    sources.a = fails
    const kept = await runAdapterOnServer(A, { force: true })
    expect(ids(kept.result)).toEqual(['eth'])
    expect(kept.stale).toEqual({ since: kept.fetchedAt })
    await savesSettled()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('Database unavailable')
    expect(String(warn.mock.calls[0][0])).not.toContain('secret')
  })
})

/** Between the app and the database, to cut it off or make it hang without touching the server. */
async function createProxy(target: URL) {
  let mode: 'up' | 'down' | 'hang' = 'up'
  const sockets = new Set<Socket>()
  const server: Server = createServer(client => {
    if (mode === 'down') return void client.destroy()
    const upstream = connect(Number(target.port || 5432), target.hostname)
    for (const [from, to] of [[client, upstream], [upstream, client]]) {
      sockets.add(from)
      from.on('data', data => { if (mode !== 'hang') to.write(data) })
      from.on('error', () => {})
      from.on('close', () => { to.destroy(); sockets.delete(from) })
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    down() {
      mode = 'down'
      sockets.forEach(socket => socket.destroy())
    },
    hang() { mode = 'hang' },
    up() { mode = 'up' },
    async close() {
      sockets.forEach(socket => socket.destroy())
      await new Promise(resolve => server.close(resolve))
    },
  }
}

const TEST_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_URL)('PostgreSQL', () => {
  const schema = `mallow_test_${process.pid}_${Date.now()}`
  let admin: Pool
  let url: string
  let proxy: Awaited<ReturnType<typeof createProxy>>

  const inSchema = (base: string) => {
    const withSchema = new URL(base)
    withSchema.searchParams.set('options', `-c search_path=${schema}`)
    return withSchema.toString()
  }
  const rows = async () => (await admin.query(
    `SELECT adapter_id, format, fetched_at, result FROM ${schema}.opportunity_results ORDER BY adapter_id`)).rows
  const savedIds = async () => (await rows())[0]?.result.opportunities.map((o: { id: string }) => o.id)
  /** The server restarts: memory and connections are gone, the database stays. */
  async function restart() {
    await savesSettled()
    forgetSavedResults()
    await closeDatabase()
  }
  const run = async (options?: { force?: boolean }) => {
    const served = await runAdapterOnServer(A, options)
    await savesSettled()
    return served
  }

  beforeAll(async () => {
    admin = new Pool({ connectionString: TEST_URL })
    await admin.query(`CREATE SCHEMA ${schema}`)
    proxy = await createProxy(new URL(TEST_URL!))
    const through = new URL(TEST_URL!)
    through.hostname = '127.0.0.1'
    through.port = String(proxy.port)
    url = inSchema(through.toString())
  })
  afterAll(async () => {
    await closeDatabase()
    await proxy.close()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  })
  beforeEach(async () => {
    vi.stubEnv('DATABASE_URL', url)
    reset()
    proxy.up()
    await closeDatabase()
    await queryDatabase('DELETE FROM opportunity_results')
  })
  afterEach(async () => {
    proxy.up()
    await savesSettled()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('migrates once, even when run again or by two processes at once', async () => {
    const pool = new Pool({ connectionString: inSchema(TEST_URL!) })
    const next = MIGRATIONS.length + 1
    const more = [...MIGRATIONS, { id: next, sql: 'CREATE TABLE later (id integer)' }]
    try {
      await Promise.all([migrate(pool, more), migrate(pool, more)])
      await migrate(pool, more)
      const { rows: applied } = await pool.query('SELECT id FROM schema_migrations ORDER BY id')
      expect(applied.map(row => row.id)).toEqual(more.map(migration => migration.id))
    } finally {
      await pool.query(`DROP TABLE IF EXISTS later; DELETE FROM schema_migrations WHERE id = ${next}`)
      await pool.end()
    }
  })

  it('serves the saved result after a restart, without calling a source', async () => {
    sources.a = answers(ok(opportunity('eth')))
    const before = await run()
    await restart()
    sources.a = fails
    const after = await run()
    expect(after).toEqual({ result: before.result, fetchedAt: before.fetchedAt, stale: undefined })
    expect(after.result.opportunities[0]).toMatchObject({ lpSharePrice: BigInt('1100000'), expiry: new Date('2030-01-01T00:00:00.000Z') })
    expect(reads.a).toBe(1)
  })

  it('keeps the last good result when the source fails, in memory and in the database', async () => {
    sources.a = answers(ok(opportunity('eth')))
    const good = await run()
    await restart()
    sources.a = fails
    const forced = await run({ force: true })
    expect(ids(forced.result)).toEqual(['eth'])
    expect(forced.stale).toEqual({ since: good.fetchedAt })
    expect(await savedIds()).toEqual(['eth'])
    expect((await rows())[0].fetched_at.getTime()).toBe(good.fetchedAt)
  })

  it('keeps the chain that failed when a result is partial, also across a restart', async () => {
    sources.a = answers(ok(opportunity('eth'), opportunity('arb', 42161)))
    await run()
    await restart()
    sources.a = answers(partial(42161, opportunity('eth')))
    const served = await run({ force: true })
    expect(ids(served.result)).toEqual(['eth', 'arb'])
    expect(served.stale?.chainIds).toEqual([42161])
    await restart()
    expect((await run()).stale?.chainIds).toEqual([42161])
  })

  it('force reads the source and saves what it answers', async () => {
    sources.a = answers(ok(opportunity('eth')))
    await run()
    sources.a = answers(ok(opportunity('eth'), opportunity('new')))
    expect(ids((await run()).result)).toEqual(['eth'])
    expect(ids((await run({ force: true })).result)).toEqual(['eth', 'new'])
    expect(await savedIds()).toEqual(['eth', 'new'])
  })

  it.each([
    ['of another format', `format = ${SAVED_FORMAT - 1}`],
    ['without a field of today', `result = jsonb_set(result, '{opportunities,0}', (result->'opportunities'->0) - 'rateToPrincipal')`],
    ['that is not a result', `result = '"text"'`],
  ])('ignores a row %s, and replaces it', async (_name, change) => {
    sources.a = answers(ok(opportunity('eth')))
    await run()
    await restart()
    await admin.query(`UPDATE ${schema}.opportunity_results SET ${change}`)
    expect(ids((await run()).result)).toEqual(['eth'])
    expect(reads.a).toBe(2)
    await restart()
    sources.a = fails
    expect(ids((await run()).result)).toEqual(['eth'])
  })

  it('does not show a result that is too old', async () => {
    sources.a = answers(ok(opportunity('eth')))
    await run()
    await restart()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + OPPORTUNITIES_MAX_AGE_MS + 1000 })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sources.a = fails
    await expect(run()).rejects.toThrow('source down')
  })

  it('reads again a dependency that is hours old before computing from it', async () => {
    sources.a = answers(ok(opportunity('eth')))
    sources.dependent = answers(ok(opportunity('d')))
    await run()
    await restart()
    await runAdapterOnServer('dependent' as AdapterId)
    expect(reads.a).toBe(1)
    await restart()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3 * OPPORTUNITIES_REFRESH_INTERVAL_MS })
    await runAdapterOnServer('dependent' as AdapterId, { force: true })
    expect(reads.a).toBe(2)
  })

  it('never saves a result computed without a dependency', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    sources.a = fails
    sources.dependent = answers(ok(opportunity('fallback')))
    expect(ids((await runAdapterOnServer('dependent' as AdapterId)).result)).toEqual(['fallback'])
    await savesSettled()
    expect(await rows()).toEqual([])
    // Kept a few seconds only.
    vi.setSystemTime(Date.now() + SHORT_CACHE_TTL_MS + 1)
    sources.a = answers(ok(opportunity('eth')))
    sources.dependent = answers(ok(opportunity('real')))
    expect(ids((await runAdapterOnServer('dependent' as AdapterId)).result)).toEqual(['real'])
  })

  it('works while the database is down, and saves again by itself when it is back', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.now() })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    sources.a = answers(ok(opportunity('eth')))
    await run()
    proxy.down()
    sources.a = answers(ok(opportunity('eth'), opportunity('new')))
    expect(ids((await run({ force: true })).result)).toEqual(['eth', 'new'])
    expect(ids((await run()).result)).toEqual(['eth', 'new'])
    expect(await savedIds()).toEqual(['eth'])
    expect(warn).toHaveBeenCalledTimes(1)

    proxy.up()
    await vi.advanceTimersByTimeAsync(DATABASE_RETRY_MS + 200) // nobody asks: the retry writes what was missed
    await savesSettled()
    expect(await savedIds()).toEqual(['eth', 'new'])
    expect(info).toHaveBeenCalledWith('Database: back')
  })

  it('does not wait for a database that hangs', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sources.a = answers(ok(opportunity('eth')))
    proxy.hang()
    const start = performance.now()
    expect(ids((await runAdapterOnServer(A)).result)).toEqual(['eth'])
    expect(performance.now() - start).toBeLessThan(5_000)
  }, 30_000)

  it('keeps a saved chain when the database could not be read during a partial refresh', async () => {
    sources.a = answers(ok(opportunity('eth'), opportunity('arb', 42161)))
    await run()
    await restart()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + HOUR })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    proxy.down()
    sources.a = answers(partial(42161, opportunity('eth')))
    const blind = await run()
    expect(ids(blind.result)).toEqual(['eth'])
    expect(blind.result.partialFailures).toHaveLength(1) // said, not silently dropped
    proxy.up()
    vi.setSystemTime(Date.now() + DATABASE_RETRY_MS + 1)
    await run({ force: true })
    expect(await savedIds()).toEqual(['eth', 'arb'])
  })
})
