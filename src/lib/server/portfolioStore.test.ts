import { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Portfolio } from '@/lib/portfolio'
import { closeDatabase, DatabaseUnavailable } from './db'
import { getFeatures } from './features'
import { readPortfolio, writePortfolio } from './portfolioStore'

const portfolio = (name: string): Portfolio => ({
  onChainAccounts: [{ address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', chainType: 'evm' }],
  manualPositions: [{ id: `manual-${name}-0`, symbol: name, balanceUsd: 1.5, apy: 0.05 } as YieldPositionManual],
})
const EMPTY: Portfolio = { onChainAccounts: [], manualPositions: [] }

describe('without a database', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('throws, and the pages are told that nothing is saved on the server', async () => {
    await expect(readPortfolio('hash')).rejects.toThrow(DatabaseUnavailable)
    await expect(writePortfolio('hash', 0, portfolio('a'))).rejects.toThrow(DatabaseUnavailable)
    expect(getFeatures().remoteSettings).toBe(false)
    vi.stubEnv('DATABASE_URL', 'postgres://localhost/mallow')
    expect(getFeatures().remoteSettings).toBe(true)
    vi.stubEnv('FEATURE_REMOTE_SETTINGS', 'off')
    expect(getFeatures().remoteSettings).toBe(false)
  })
})

/** As in opportunities.test.ts: a schema of its own, dropped at the end. CI sets TEST_DATABASE_URL. */
const TEST_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_URL)('PostgreSQL', () => {
  const schema = `mallow_portfolio_${process.pid}_${Date.now()}`
  let admin: Pool

  beforeAll(async () => {
    admin = new Pool({ connectionString: TEST_URL })
    await admin.query(`CREATE SCHEMA ${schema}`)
    const url = new URL(TEST_URL!)
    url.searchParams.set('options', `-c search_path=${schema}`)
    vi.stubEnv('DATABASE_URL', url.toString())
  })
  afterAll(async () => {
    await closeDatabase()
    vi.unstubAllEnvs()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  })

  it('writes only over the version it was made from, and deletes an empty portfolio', async () => {
    expect(await readPortfolio('one')).toBeNull()
    expect(await writePortfolio('one', 0, portfolio('a'))).toBe(1)
    expect(await readPortfolio('one')).toEqual({ ...portfolio('a'), version: 1 })
    expect(await writePortfolio('one', 0, portfolio('b'))).toBeUndefined()
    expect(await writePortfolio('one', 1, portfolio('b'))).toBe(2)
    expect(await writePortfolio('one', 1, portfolio('c'))).toBeUndefined()
    expect(await writePortfolio('one', 1, EMPTY)).toBeUndefined()
    expect(await readPortfolio('one')).toEqual({ ...portfolio('b'), version: 2 })
    // The same portfolio twice is two entries.
    expect(await writePortfolio('two', 0, portfolio('b'))).toBe(1)

    expect(await writePortfolio('one', 2, EMPTY)).toBe(0)
    expect(await writePortfolio('one', 2, EMPTY)).toBe(0) // already gone
    expect(await writePortfolio('one', 2, portfolio('a'))).toBeUndefined()
    expect(await readPortfolio('one')).toBeNull()
    expect((await admin.query(`SELECT id_hash FROM ${schema}.portfolios`)).rows).toEqual([{ id_hash: 'two' }])
  })
})
