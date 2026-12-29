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
    // Accounts (ADR 0021), all named `accounts_*`: that is what the backup dumps. The first four tables are what Better
    // Auth 1.7.32 asks for (its `getMigrations`, checked by a test). Created also when accounts are off, and empty then.
    id: 2,
    sql: `CREATE TABLE accounts_user (
      id text PRIMARY KEY,
      name text NOT NULL,
      email text NOT NULL UNIQUE,
      "emailVerified" boolean NOT NULL,
      image text,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE accounts_session (
      id text PRIMARY KEY,
      "expiresAt" timestamptz NOT NULL,
      token text NOT NULL UNIQUE,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL,
      "ipAddress" text,
      "userAgent" text,
      "userId" text NOT NULL REFERENCES accounts_user (id) ON DELETE CASCADE
    );
    CREATE INDEX "accounts_session_userId_idx" ON accounts_session ("userId");
    CREATE TABLE accounts_identity (
      id text PRIMARY KEY,
      "accountId" text NOT NULL,
      "providerId" text NOT NULL,
      "userId" text NOT NULL REFERENCES accounts_user (id) ON DELETE CASCADE,
      "accessToken" text,
      "refreshToken" text,
      "idToken" text,
      "accessTokenExpiresAt" timestamptz,
      "refreshTokenExpiresAt" timestamptz,
      scope text,
      password text,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL
    );
    CREATE INDEX "accounts_identity_userId_idx" ON accounts_identity ("userId");
    CREATE TABLE accounts_verification (
      id text PRIMARY KEY,
      identifier text NOT NULL,
      value text NOT NULL,
      "expiresAt" timestamptz NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX accounts_verification_identifier_idx ON accounts_verification (identifier);
    CREATE TABLE accounts_settings (
      user_id text PRIMARY KEY REFERENCES accounts_user (id) ON DELETE CASCADE,
      version integer NOT NULL,
      data text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE accounts_deletions (
      user_id text PRIMARY KEY,
      deleted_at timestamptz NOT NULL DEFAULT now()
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
