import { Pool } from 'pg'
import { DATABASE_CONNECT_TIMEOUT_MS, DATABASE_MAX_CONNECTIONS, DATABASE_QUERY_TIMEOUT_MS, DATABASE_RETRY_MS } from '../limits'
import { processState } from '../processState'
import { migrate } from './migrations'

/**
 * PostgreSQL (ADR 0022), optional: `DATABASE_URL`, server only. The app must work without it, so every query can
 * throw `DatabaseUnavailable`. Connects and migrates on first use; after a failure it leaves the database alone for a
 * while, then tries again.
 */

export class DatabaseUnavailable extends Error {}

type State = { pool?: Pool; url?: string; migrated?: Promise<void>; retryAt: number; isDown: boolean }

const state = processState<State>('database', () => ({ retryAt: 0, isDown: false }))

export const isDatabaseConfigured = () => !!process.env.DATABASE_URL

/** A connection string holds the password: never in a log. */
const withoutCredentials = (text: string) => text.replace(/\/\/[^/\s@]*@/g, '//***@')

function getPool(url: string): Pool {
  if (state.pool && state.url === url) return state.pool
  state.pool = new Pool({
    connectionString: url,
    max: DATABASE_MAX_CONNECTIONS,
    connectionTimeoutMillis: DATABASE_CONNECT_TIMEOUT_MS,
    query_timeout: DATABASE_QUERY_TIMEOUT_MS,
    statement_timeout: DATABASE_QUERY_TIMEOUT_MS,
    allowExitOnIdle: true,
  })
  // An idle connection that drops (the database restarts): the next query reports it.
  state.pool.on('error', () => {})
  state.url = url
  state.migrated = undefined
  return state.pool
}

/** Errors of the query itself (bad data, broken constraint): the database works, the caller gets them as they are. */
const isQueryError = (error: unknown) => /^(22|23)/.test(String((error as { code?: unknown })?.code ?? ''))

export async function queryDatabase<Row extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<Row[]> {
  const url = process.env.DATABASE_URL
  if (!url) throw new DatabaseUnavailable('DATABASE_URL is not set')
  if (Date.now() < state.retryAt) throw new DatabaseUnavailable('Database is down: not tried again yet')
  try {
    const pool = getPool(url)
    await (state.migrated ??= migrate(pool))
    const { rows } = await pool.query<Row>(sql, params)
    if (state.isDown) console.info('Database: back')
    state.isDown = false
    return rows
  } catch (error) {
    if (isQueryError(error)) throw error
    state.migrated = undefined // the database may have been recreated: look at the schema again
    state.retryAt = Date.now() + DATABASE_RETRY_MS
    const message = withoutCredentials((error as Error).message)
    if (!state.isDown) console.warn(`Database unavailable, working from memory until it answers again: ${message}`)
    state.isDown = true
    throw new DatabaseUnavailable(message)
  }
}

/**
 * The pool itself, checked and migrated: for a library that takes the connection (Better Auth, ADR 0021). Throws
 * `DatabaseUnavailable` like a query.
 */
export async function getDatabasePool(): Promise<Pool> {
  await queryDatabase('SELECT 1')
  return state.pool!
}

/** For tests: forgets the connection, as a restart of the server does. */
export async function closeDatabase() {
  const { pool } = state
  Object.assign(state, { pool: undefined, url: undefined, migrated: undefined, retryAt: 0, isDown: false })
  // A connection to a database that hangs may never close: don't wait for it for ever.
  await Promise.race([pool?.end().catch(() => {}), new Promise(resolve => setTimeout(resolve, 1_000).unref())])
}
