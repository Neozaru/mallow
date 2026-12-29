/**
 * The accounts (ADR 0021): Better Auth's tables and ours, `accounts_*` in the PostgreSQL of ADR 0022, created by its
 * numbered migrations. Better Auth gets the same pool as the rest of the app. Nothing here runs when accounts are off.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { betterAuth } from 'better-auth'
import { emailOTP } from 'better-auth/plugins/email-otp'
import type { Pool } from 'pg'
import type { RemoteSettings, SyncedSettings } from '@/lib/accountSettings'
import { getDatabasePool, queryDatabase } from '../db'
import { CODE_ATTEMPTS, CODE_TTL_SECONDS, SESSION_TTL_SECONDS } from '../limits'
import type { AccountsConfig } from './config'

/** `__Host-`: a PR preview, on the same site, can't set or override it for mallow.money. */
export const SESSION_COOKIE = '__Host-mallow.session'

function createAuth(config: AccountsConfig, pool: Pool) {
  return betterAuth({
    appName: 'mallow',
    baseURL: config.origin,
    secret: config.secret,
    database: pool,
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    // One limiter, ours (rateLimited): Better Auth's trusts X-Forwarded-For.
    rateLimit: { enabled: false },
    // Never an email or a code in the logs: only the message, and not one that holds an address.
    logger: { level: 'error', log: (level, message) => console.error('accounts:', level, message.includes('@') ? '' : message) },
    // The table names are the ones of the migration.
    account: { modelName: 'accounts_identity' },
    verification: { modelName: 'accounts_verification' },
    session: { modelName: 'accounts_session', expiresIn: SESSION_TTL_SECONDS, updateAge: 86_400, freshAge: 86_400 },
    user: {
      modelName: 'accounts_user',
      deleteUser: {
        enabled: true,
        // Its id and the date stay: a restored backup deletes the account again.
        afterDelete: async user => {
          await queryDatabase('INSERT INTO accounts_deletions (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id])
        },
      },
    },
    advanced: {
      // It would add `__Secure-` in front of our `__Host-` name.
      useSecureCookies: false,
      cookies: { session_token: { name: SESSION_COOKIE, attributes: { secure: true, httpOnly: true, sameSite: 'lax', path: '/' } } },
      ipAddress: { disableIpTracking: true },
    },
    databaseHooks: {
      session: { create: { before: async session => ({ data: { ...session, ipAddress: '', userAgent: '' } }) } },
    },
    plugins: [emailOTP({
      otpLength: 6,
      expiresIn: CODE_TTL_SECONDS,
      allowedAttempts: CODE_ATTEMPTS,
      storeOTP: 'hashed',
      // Never called: /api/account/code creates the code and sends it itself, so that a failure is reported.
      sendVerificationOTP: async () => {},
    })],
  })
}

/** After a restore: accounts deleted since the backup are deleted again, with their sessions and settings. */
const replayDeletions = () =>
  queryDatabase('DELETE FROM accounts_user WHERE id IN (SELECT user_id FROM accounts_deletions)')

async function open(config: AccountsConfig, pool: Pool) {
  const auth = createAuth(config, pool)
  await replayDeletions()

  // AES-256-GCM, bound to its user: iv, tag, then the encrypted JSON.
  const encrypt = (userId: string, settings: SyncedSettings) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', config.dataKey, iv)
    cipher.setAAD(Buffer.from(userId))
    const data = Buffer.concat([cipher.update(JSON.stringify(settings), 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
  }
  const decrypt = (userId: string, stored: string): SyncedSettings => {
    const bytes = Buffer.from(stored, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', config.dataKey, bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(userId))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'))
  }

  const readSettings = async (userId: string): Promise<RemoteSettings & { updatedAt: string | null }> => {
    const [row] = await queryDatabase<{ version: number; data: string; updated_at: Date }>(
      'SELECT version, data, updated_at FROM accounts_settings WHERE user_id = $1', [userId])
    return row
      ? { version: row.version, settings: decrypt(userId, row.data), updatedAt: row.updated_at.toISOString() }
      : { version: 0, settings: null, updatedAt: null }
  }

  /** The new version, or null when `baseVersion` is no longer the saved one. */
  const writeSettings = async (userId: string, baseVersion: number, settings: SyncedSettings): Promise<number | null> => {
    const data = encrypt(userId, settings)
    const written = baseVersion === 0
      ? await queryDatabase(
        'INSERT INTO accounts_settings (user_id, version, data) VALUES ($1, 1, $2) ON CONFLICT DO NOTHING RETURNING version',
        [userId, data])
      : await queryDatabase(
        'UPDATE accounts_settings SET version = version + 1, data = $2, updated_at = now() WHERE user_id = $1 AND version = $3 RETURNING version',
        [userId, data, baseVersion])
    return written.length === 1 ? baseVersion + 1 : null
  }

  const listSessions = (userId: string) => queryDatabase<{ createdAt: Date; expiresAt: Date }>(
    'SELECT "createdAt", "expiresAt" FROM accounts_session WHERE "userId" = $1 ORDER BY "createdAt"', [userId])

  return { config, auth, readSettings, writeSettings, listSessions }
}

export type Accounts = Awaited<ReturnType<typeof open>>

let opened: { pool: Pool; accounts: Promise<Accounts> } | undefined

/** Throws `DatabaseUnavailable` while the database is down. */
export async function openAccounts(config: AccountsConfig): Promise<Accounts> {
  let pool: Pool
  try {
    pool = await getDatabasePool()
  } catch (error) {
    opened = undefined // it may come back restored: the deletions are looked at again
    throw error
  }
  if (opened?.pool !== pool) {
    const accounts = open(config, pool)
    opened = { pool, accounts }
    // A failure is tried again at the next request.
    accounts.catch(() => { opened = undefined })
  }
  return opened.accounts
}

/** For tests. */
export function closeAccounts() {
  opened = undefined
}
