/**
 * The account routes, with a fake mail provider (ADR 0021). No network. Those that keep something need a real
 * PostgreSQL: they run when TEST_DATABASE_URL points to one (CI does), in a schema of their own that they drop.
 */
import { readFileSync } from 'node:fs'
import { getMigrations } from 'better-auth/db/migration'
import { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import account from '@/pages/api/account'
import code from '@/pages/api/account/code'
import exportData from '@/pages/api/account/export'
import settingsRoute from '@/pages/api/account/settings'
import signIn from '@/pages/api/account/sign-in'
import signOut from '@/pages/api/account/sign-out'
import { closeDatabase, queryDatabase } from '@/lib/server/db'
import { resetRateLimits } from '@/lib/server/rateLimit'
import { closeAccounts, openAccounts, SESSION_COOKIE } from './accounts'
import { ACCOUNT_ENV, getAccountsConfig } from './config'
import { SCALEWAY_EMAILS_URL } from './mail'

const ORIGIN = 'https://mallow.example'
const WALLET = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SETTINGS = { onChainAccounts: [{ address: WALLET, chainType: 'evm' }], manualPositions: [] }
/** Nothing listens on port 1. */
const DEAD_DATABASE = 'postgres://mallow:secret@127.0.0.1:1/mallow'

let mails: { to: string; code: string }[]
const env = (databaseUrl = DEAD_DATABASE) => ({
  BETTER_AUTH_URL: ORIGIN,
  BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret!',
  DATABASE_URL: databaseUrl,
  ACCOUNTS_KEY: Buffer.alloc(32, 7).toString('base64'),
  ACCOUNTS_MAIL_FROM: 'signin@mail.mallow.example',
  SCALEWAY_SECRET_KEY: 'scw-test',
  SCALEWAY_PROJECT_ID: 'project-test',
  PRIVACY_CONTACT_NAME: 'mallow',
  PRIVACY_CONTACT_EMAIL: 'privacy@mallow.example',
})
const useSettings = (databaseUrl?: string) => {
  for (const [name, value] of Object.entries(env(databaseUrl))) vi.stubEnv(name, value)
}

type Call = { method?: string; body?: unknown; cookie?: string; origin?: string | null }

async function call(handler: (req: never, res: never) => unknown, { method = 'POST', body, cookie, origin = ORIGIN }: Call = {}) {
  const res = { status: 0, body: undefined as never, headers: {} as Record<string, string | string[]> }
  const response = {
    status: (status: number) => { res.status = status; return response },
    json: (json: never) => { res.body = json; return response },
    setHeader: (name: string, value: string | string[]) => { res.headers[name] = value },
  }
  const req = {
    method, body, query: {}, socket: { remoteAddress: '10.0.0.1' },
    headers: { ...(cookie && { cookie }), ...(origin && { origin }), 'user-agent': 'TestBrowser' },
  }
  await handler(req as never, response as never)
  return res
}

const setCookie = (res: { headers: Record<string, string | string[]> }) => (res.headers['Set-Cookie'] as string[] | undefined)?.[0] ?? ''

/** A signed-in browser's cookie. */
async function signedIn(email: string) {
  expect((await call(code, { body: { email } })).status).toBe(200)
  const res = await call(signIn, { body: { email, code: mails.at(-1)!.code } })
  expect(res.status).toBe(200)
  return setCookie(res).split(';')[0]
}

const save = (cookie: string, version: number, settings: unknown = SETTINGS) =>
  call(settingsRoute, { method: 'PUT', cookie, body: { version, settings } })

beforeEach(() => {
  mails = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(SCALEWAY_EMAILS_URL)
    const mail = JSON.parse(init.body as string)
    mails.push({ to: mail.to[0].email, code: mail.text.match(/\d{6}/)![0] })
    return new Response('{}', { status: 200 })
  }))
  resetRateLimits()
})

afterEach(async () => {
  closeAccounts()
  await closeDatabase()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('accounts off', () => {
  it.each(ACCOUNT_ENV)('are off without %s', async name => {
    useSettings()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv(name, '')
    expect(getAccountsConfig()).toBeNull()
    expect((await call(account, { method: 'GET' })).body).toEqual({ enabled: false })
    for (const handler of [code, signIn, signOut, settingsRoute, exportData]) {
      expect((await call(handler, { body: { email: 'a@example.com' } })).status).toBe(404)
    }
    expect((await call(account, { method: 'DELETE' })).status).toBe(404)
    expect(mails).toEqual([])
  })

  it('say nothing in the logs on a server that only has a database', async () => {
    vi.resetModules() // the warning is said once per process: a fresh one
    const fresh = await import('./config')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(fresh.getAccountsConfig({ DATABASE_URL: DEAD_DATABASE })).toBeNull()
    expect(warn).not.toHaveBeenCalled()
    expect(fresh.getAccountsConfig({ DATABASE_URL: DEAD_DATABASE, BETTER_AUTH_URL: ORIGIN })).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('refuses a short secret, a short key and a plain http address', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(getAccountsConfig({ ...env(), BETTER_AUTH_SECRET: 'short' })).toBeNull()
    expect(getAccountsConfig({ ...env(), ACCOUNTS_KEY: 'short' })).toBeNull()
    expect(getAccountsConfig({ ...env(), BETTER_AUTH_URL: 'http://mallow.example' })).toBeNull()
    expect(getAccountsConfig(env())).not.toBeNull()
  })

  it('get no account setting in PR previews', () => {
    const script = readFileSync('deploy/previews/mallow-previews.sh', 'utf8')
    for (const name of ACCOUNT_ENV) expect(script).not.toContain(name)
    expect(script).not.toContain('env-file')
  })
})

describe('database down', () => {
  it('says so to every account route, sends no mail and keeps the password out of the logs', async () => {
    useSettings()
    const logs = [vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map(spy => spy.mockImplementation(() => {}))
    const status = await call(account, { method: 'GET' })
    expect([status.status, status.body]).toEqual([200, { enabled: true, unavailable: true }])
    const cookie = `${SESSION_COOKIE}=anything`
    for (const res of [
      await call(code, { body: { email: 'a@example.com' } }),
      await call(signIn, { body: { email: 'a@example.com', code: '123456' } }),
      await call(signOut, { cookie }),
      await save(cookie, 0),
      await call(settingsRoute, { method: 'GET', cookie }),
      await call(exportData, { method: 'GET', cookie }),
      await call(account, { method: 'DELETE', cookie }),
    ]) expect([res.status, res.body]).toEqual([503, { error: 'unavailable' }])
    expect(mails).toEqual([])
    expect(JSON.stringify(logs.map(log => log.mock.calls))).not.toContain('secret@')
  })
})

const TEST_URL = process.env.TEST_DATABASE_URL

describe.skipIf(!TEST_URL)('with PostgreSQL', () => {
  const schema = `mallow_accounts_test_${process.pid}_${Date.now()}`
  let admin: Pool
  let url: string

  const rows = async (table: string) => (await admin.query(`SELECT * FROM ${schema}.${table}`)).rows

  beforeAll(async () => {
    admin = new Pool({ connectionString: TEST_URL })
    await admin.query(`CREATE SCHEMA ${schema}`)
    const inSchema = new URL(TEST_URL!)
    inSchema.searchParams.set('options', `-c search_path=${schema}`)
    url = inSchema.toString()
  })
  afterAll(async () => {
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
  })
  beforeEach(async () => {
    useSettings(url)
    await queryDatabase('TRUNCATE accounts_user, accounts_verification, accounts_deletions CASCADE') // migrates first
  })

  it('has the tables Better Auth asks for, from our migrations', async () => {
    const { auth } = await openAccounts(getAccountsConfig()!)
    const { toBeCreated, toBeAdded } = await getMigrations(auth.options)
    expect([toBeCreated, toBeAdded]).toEqual([[], []])
  })

  describe('sign-in', () => {
    it('emails a code and sets a __Host- cookie, with no IP address or browser name kept', async () => {
      const res = await call(code, { body: { email: 'Someone@Example.com' } })
      expect(res.status).toBe(200)
      expect(mails).toEqual([{ to: 'someone@example.com', code: expect.stringMatching(/^\d{6}$/) }])

      const signed = await call(signIn, { body: { email: 'someone@example.com', code: mails[0].code } })
      expect(signed.body).toEqual({ user: { id: expect.any(String), email: 'someone@example.com' } })
      const cookie = setCookie(signed)
      expect(cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`))
      for (const attribute of ['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax']) expect(cookie).toContain(attribute)
      expect(cookie).not.toMatch(/Domain=/i)

      expect(await rows('accounts_session')).toEqual([expect.objectContaining({ ipAddress: '', userAgent: '' })])

      const status = await call(account, { method: 'GET', cookie: cookie.split(';')[0] })
      expect(status.body).toMatchObject({ enabled: true, user: { email: 'someone@example.com' } })
    })

    it('stores the code hashed, and gives up after 3 wrong tries', async () => {
      await call(code, { body: { email: 'a@example.com' } })
      const stored = await rows('accounts_verification')
      expect(stored).toHaveLength(1)
      expect(JSON.stringify(stored)).not.toContain(mails[0].code)

      const wrong = mails[0].code === '000000' ? '111111' : '000000'
      for (let i = 0; i < 3; i++) {
        expect((await call(signIn, { body: { email: 'a@example.com', code: wrong } })).status).toBe(400)
      }
      expect((await call(signIn, { body: { email: 'a@example.com', code: mails[0].code } })).status).toBe(400)
    })

    it('sends at most 3 codes to an address in 15 minutes', async () => {
      const ask = () => call(code, { body: { email: 'a@example.com' } })
      for (let i = 0; i < 3; i++) expect((await ask()).status).toBe(200)
      expect((await ask()).status).toBe(429)
      expect(mails).toHaveLength(3)
    })

    it('reports a mail the provider refuses, without logging the address', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })))
      expect((await call(code, { body: { email: 'a@example.com' } })).status).toBe(500)
      expect(JSON.stringify(log.mock.calls)).not.toContain('a@example.com')
    })

    it('refuses a change asked by another origin, or by none', async () => {
      for (const origin of ['https://preview-1.mallow.example', null]) {
        expect((await call(code, { body: { email: 'a@example.com' }, origin })).status).toBe(403)
      }
      const cookie = await signedIn('a@example.com')
      const other = { cookie, origin: 'https://preview-1.mallow.example' }
      expect((await call(settingsRoute, { ...other, method: 'PUT', body: { version: 0, settings: SETTINGS } })).status).toBe(403)
      expect((await call(account, { ...other, method: 'DELETE' })).status).toBe(403)
      expect((await call(signOut, other)).status).toBe(403)
    })

    it('ends the session at sign out', async () => {
      const cookie = await signedIn('a@example.com')
      const res = await call(signOut, { cookie })
      expect(setCookie(res)).toContain('Max-Age=0')
      expect((await call(settingsRoute, { method: 'GET', cookie })).status).toBe(401)
    })
  })

  describe('saved settings', () => {
    it('are saved with a version, and a change made from an old one is refused', async () => {
      const cookie = await signedIn('a@example.com')
      const read = () => call(settingsRoute, { method: 'GET', cookie })
      expect((await read()).body).toMatchObject({ version: 0, settings: null })
      expect((await save(cookie, 0)).body).toEqual({ version: 1 })
      expect((await save(cookie, 1, { ...SETTINGS, onChainAccounts: [] })).body).toEqual({ version: 2 })
      for (const old of [0, 1, 5]) expect((await save(cookie, old)).status).toBe(409)
      expect((await save(cookie, 2 ** 40)).status).toBe(400)
      expect((await read()).body).toMatchObject({ version: 2, settings: { onChainAccounts: [] } })
    })

    it('refuses exchange keys and any other field', async () => {
      const cookie = await signedIn('a@example.com')
      for (const settings of [
        { ...SETTINGS, apiKeys: { binanceApiKey: 'k' } },
        { ...SETTINGS, onChainAccounts: [{ address: WALLET, chainType: 'evm', apiKey: 'k' }] },
        { ...SETTINGS, onChainAccounts: [{ address: 'not an address', chainType: 'evm' }] },
      ]) expect((await save(cookie, 0, settings)).status).toBe(400)
      expect((await call(settingsRoute, { method: 'GET', cookie })).body).toMatchObject({ version: 0 })
    })

    it('are encrypted in the database, and only their owner reads them', async () => {
      const cookie = await signedIn('a@example.com')
      await save(cookie, 0)
      const stored = await rows('accounts_settings')
      expect(stored).toHaveLength(1)
      expect(JSON.stringify(stored).toLowerCase()).not.toContain(WALLET.slice(2).toLowerCase())
      const other = await signedIn('b@example.com')
      expect((await call(settingsRoute, { method: 'GET', cookie: other })).body).toMatchObject({ version: 0, settings: null })
    })

    it('are exported with the email and the sign-in dates', async () => {
      const cookie = await signedIn('a@example.com')
      await save(cookie, 0)
      const res = await call(exportData, { method: 'GET', cookie })
      expect(res.headers['Content-Disposition']).toContain('attachment')
      expect(res.body).toMatchObject({ email: 'a@example.com', settings: SETTINGS, signIns: [expect.anything()] })
    })

    it('are refused while the database is down, and are as before when it is back', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const cookie = await signedIn('a@example.com')
      await save(cookie, 0)

      vi.stubEnv('DATABASE_URL', DEAD_DATABASE)
      expect((await save(cookie, 1, { ...SETTINGS, onChainAccounts: [] })).status).toBe(503)

      await closeDatabase() // as after the pause before the next try
      vi.stubEnv('DATABASE_URL', url)
      expect((await call(settingsRoute, { method: 'GET', cookie })).body).toMatchObject({ version: 1, settings: SETTINGS })
    })
  })

  describe('delete', () => {
    it('removes every row, and again after an older backup is put back', async () => {
      const cookie = await signedIn('a@example.com')
      await save(cookie, 0)
      const tables = ['accounts_user', 'accounts_session', 'accounts_settings']
      const backup = await Promise.all(tables.map(rows))

      const res = await call(account, { method: 'DELETE', cookie })
      expect(res.status).toBe(200)
      expect(setCookie(res)).toContain('Max-Age=0')
      const count = async () => (await Promise.all(tables.map(rows))).map(found => found.length)
      expect(await count()).toEqual([0, 0, 0])
      expect(await rows('accounts_deletions')).toEqual([{ user_id: expect.any(String), deleted_at: expect.any(Date) }])

      closeAccounts() // the app is stopped for a restore
      for (const [index, table] of tables.entries()) {
        await admin.query(`INSERT INTO ${schema}.${table} SELECT * FROM json_populate_recordset(NULL::${schema}.${table}, $1)`,
          [JSON.stringify(backup[index])])
      }
      expect(await count()).toEqual([1, 1, 1])
      await openAccounts(getAccountsConfig()!)
      expect(await count()).toEqual([0, 0, 0])
    })

    it('asks for a new code when the sign-in is older than a day', async () => {
      const cookie = await signedIn('a@example.com')
      await admin.query(`UPDATE ${schema}.accounts_session SET "createdAt" = now() - interval '2 days'`)
      const res = await call(account, { method: 'DELETE', cookie })
      expect([res.status, res.body]).toEqual([403, { error: 'sign-in-again' }])
      expect(await rows('accounts_user')).toHaveLength(1)
    })
  })
})
