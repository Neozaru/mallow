import type { Pool, PoolClient } from 'pg'

export type Migration = { id: number; sql: string }

/**
 * The schema, oldest first. Each one runs once per database. Never edit or renumber one that was merged: add the next.
 * In TypeScript and not in .sql files, so that the Next build carries them.
 */
export const MIGRATIONS: Migration[] = [
  {
    // The last good result of each adapter (ADR 0022).
    id: 1,
    sql: `CREATE TABLE opportunity_results (
      adapter_id text PRIMARY KEY,
      format integer NOT NULL,
      fetched_at timestamptz NOT NULL,
      result jsonb NOT NULL,
      stale jsonb NOT NULL
    )`,
  },
  {
    // Wallets and manual positions, by the SHA-256 of the browser's secret id (ADR 0024).
    id: 2,
    sql: `CREATE TABLE portfolios (
      id_hash text PRIMARY KEY,
      version integer NOT NULL,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`,
  },
]

const LOCK_KEY = 4_712_022 // any number, the same for every process of mallow
const ignore = () => {}

/** Applies what is missing, in one transaction. Safe to run again, and by two processes at once (advisory lock). */
export async function migrate(pool: Pool, migrations: Migration[] = MIGRATIONS): Promise<void> {
  const client: PoolClient = await pool.connect()
  client.on('error', ignore) // a lost connection fails the query below: without a listener it would end the process
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY])
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    const { rows } = await client.query<{ id: number }>('SELECT id FROM schema_migrations')
    const applied = new Set(rows.map(row => row.id))
    for (const { id, sql } of migrations) {
      if (applied.has(id)) continue
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [id])
    }
    await client.query('COMMIT')
    client.removeListener('error', ignore)
    client.release()
  } catch (error) {
    client.release(true) // closes the connection: the server drops the transaction
    throw error
  }
}
