/**
 * The accounts database (ADR 0021): one SQLite file, Better Auth's tables and ours. Opened at the first account
 * request, never when accounts are off.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { emailOTP } from 'better-auth/plugins/email-otp'
import type { RemoteSettings, SyncedSettings } from '@/lib/accountSettings'
import { CODE_ATTEMPTS, CODE_TTL_SECONDS, SESSION_TTL_SECONDS } from '../limits'
import type { AccountsConfig } from './config'

/** `__Host-`: a PR preview, on the same site, can't set or override it for mallow.money. */
export const SESSION_COOKIE = '__Host-mallow.session'

/** Ids and dates of deleted accounts, next to the database: a restored backup deletes them again. */
export const deletionLogPath = (dbPath: string) => join(dirname(dbPath), 'deletions.log')

function createAuth(config: AccountsConfig, db: DatabaseSync) {
  return betterAuth({
    appName: 'mallow',
    baseURL: config.origin,
    secret: config.secret,
    database: db,
    trustedOrigins: [config.origin],
    telemetry: { enabled: false },
    // One limiter, ours (rateLimited): Better Auth's trusts X-Forwarded-For.
    rateLimit: { enabled: false },
    // Never an email or a code in the logs: only the message, and not one that holds an address.
    logger: { level: 'error', log: (level, message) => console.error('accounts:', level, message.includes('@') ? '' : message) },
    session: { expiresIn: SESSION_TTL_SECONDS, updateAge: 86_400, freshAge: 86_400 },
    user: {
      deleteUser: {
        enabled: true,
        afterDelete: async user => appendFileSync(deletionLogPath(config.dbPath), `${new Date().toISOString()} ${user.id}\n`),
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

function deleteUserRows(db: DatabaseSync, userId: string) {
  for (const table of ['mallow_settings', 'session', 'account']) db.prepare(`DELETE FROM ${table} WHERE userId = ?`).run(userId)
  db.prepare('DELETE FROM user WHERE id = ?').run(userId)
}

/** After a restore: accounts deleted since the backup are deleted again. */
function replayDeletions(db: DatabaseSync, dbPath: string) {
  let log = ''
  try {
    log = readFileSync(deletionLogPath(dbPath), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  for (const line of log.split('\n')) {
    const userId = line.split(' ')[1]
    if (userId) deleteUserRows(db, userId)
  }
}

async function open(config: AccountsConfig) {
  // Not a static import: nothing of SQLite is loaded when accounts are off.
  const { DatabaseSync } = await import('node:sqlite')
  mkdirSync(dirname(config.dbPath), { recursive: true })
  const db = new DatabaseSync(config.dbPath)
  db.exec('PRAGMA busy_timeout = 5000') // the backup reads the same file
  const auth = createAuth(config, db)
  // Migrations only add, so the previous image still runs on the same file.
  await (await getMigrations(auth.options)).runMigrations()
  db.exec(`CREATE TABLE IF NOT EXISTS mallow_settings (
    userId TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    data TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`)
  replayDeletions(db, config.dbPath)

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

  const readSettings = (userId: string): RemoteSettings & { updatedAt: string | null } => {
    const row = db.prepare('SELECT version, data, updatedAt FROM mallow_settings WHERE userId = ?').get(userId) as
      { version: number; data: string; updatedAt: string } | undefined
    return row
      ? { version: row.version, settings: decrypt(userId, row.data), updatedAt: row.updatedAt }
      : { version: 0, settings: null, updatedAt: null }
  }

  /** The new version, or null when `baseVersion` is no longer the saved one. */
  const writeSettings = (userId: string, baseVersion: number, settings: SyncedSettings): number | null => {
    const data = encrypt(userId, settings)
    const now = new Date().toISOString()
    const { changes } = baseVersion === 0
      ? db.prepare('INSERT OR IGNORE INTO mallow_settings (userId, version, data, updatedAt) VALUES (?, 1, ?, ?)').run(userId, data, now)
      : db.prepare('UPDATE mallow_settings SET version = version + 1, data = ?, updatedAt = ? WHERE userId = ? AND version = ?')
        .run(data, now, userId, baseVersion)
    return Number(changes) === 1 ? baseVersion + 1 : null
  }

  const listSessions = (userId: string) =>
    db.prepare('SELECT createdAt, expiresAt FROM session WHERE userId = ? ORDER BY createdAt').all(userId)

  return { config, db, auth, readSettings, writeSettings, listSessions }
}

export type Accounts = Awaited<ReturnType<typeof open>>

let opened: { path: string; accounts: Promise<Accounts> } | undefined

export function openAccounts(config: AccountsConfig): Promise<Accounts> {
  if (opened?.path !== config.dbPath) {
    const accounts = open(config)
    opened = { path: config.dbPath, accounts }
    // A failure (full disk, bad file) is tried again at the next request.
    accounts.catch(() => { opened = undefined })
  }
  return opened.accounts
}

/** For tests. */
export function closeAccounts() {
  opened?.accounts.then(({ db }) => db.close(), () => {})
  opened = undefined
}
