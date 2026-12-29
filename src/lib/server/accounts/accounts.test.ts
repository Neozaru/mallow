/** The account routes on a temporary database, with a fake mail provider (ADR 0021). No network. */
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import account from '@/pages/api/account'
import code from '@/pages/api/account/code'
import exportData from '@/pages/api/account/export'
import settingsRoute from '@/pages/api/account/settings'
import signIn from '@/pages/api/account/sign-in'
import signOut from '@/pages/api/account/sign-out'
import { resetRateLimits } from '@/lib/server/rateLimit'
import { closeAccounts, deletionLogPath, openAccounts, SESSION_COOKIE } from './accounts'
import { ACCOUNT_ENV, getAccountsConfig } from './config'
import { SCALEWAY_EMAILS_URL } from './mail'

const ORIGIN = 'https://mallow.example'
const WALLET = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SETTINGS = { onChainAccounts: [{ address: WALLET, chainType: 'evm' }], manualPositions: [] }

let dir: string
let mails: { to: string; code: string }[]
const env = () => ({
  BETTER_AUTH_URL: ORIGIN,
  BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret!',
  ACCOUNTS_DB: join(dir, 'accounts.sqlite'),
  ACCOUNTS_KEY: Buffer.alloc(32, 7).toString('base64'),
  ACCOUNTS_MAIL_FROM: 'signin@mail.mallow.example',
  SCALEWAY_SECRET_KEY: 'scw-test',
  SCALEWAY_PROJECT_ID: 'project-test',
  PRIVACY_CONTACT_NAME: 'mallow',
  PRIVACY_CONTACT_EMAIL: 'privacy@mallow.example',
})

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
  dir = mkdtempSync(join(tmpdir(), 'mallow-accounts-'))
  mails = []
  for (const [name, value] of Object.entries(env())) vi.stubEnv(name, value)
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
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

describe('accounts off', () => {
  it.each(ACCOUNT_ENV)('are off without %s', async name => {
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

    const { db } = await openAccounts(getAccountsConfig()!)
    expect(db.prepare('SELECT ipAddress, userAgent FROM session').all()).toEqual([{ ipAddress: '', userAgent: '' }])

    const status = await call(account, { method: 'GET', cookie: cookie.split(';')[0] })
    expect(status.body).toMatchObject({ enabled: true, user: { email: 'someone@example.com' } })
  })

  it('stores the code hashed, and gives up after 3 wrong tries', async () => {
    await call(code, { body: { email: 'a@example.com' } })
    const { db } = await openAccounts(getAccountsConfig()!)
    expect(JSON.stringify(db.prepare('SELECT * FROM verification').all())).not.toContain(mails[0].code)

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
    log.mockRestore()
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
    closeAccounts()
    expect(readFileSync(env().ACCOUNTS_DB, 'latin1').toLowerCase()).not.toContain(WALLET.slice(2).toLowerCase())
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
})

describe('delete', () => {
  it('removes every row, and again after an older backup is put back', async () => {
    const path = env().ACCOUNTS_DB
    const cookie = await signedIn('a@example.com')
    await save(cookie, 0)
    closeAccounts()
    copyFileSync(path, `${path}.backup`)

    const res = await call(account, { method: 'DELETE', cookie })
    expect(res.status).toBe(200)
    expect(setCookie(res)).toContain('Max-Age=0')
    const rows = async () => {
      const { db } = await openAccounts(getAccountsConfig()!)
      return ['user', 'session', 'mallow_settings'].map(table => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n)
    }
    expect(await rows()).toEqual([0, 0, 0])
    expect(readFileSync(deletionLogPath(path), 'utf8')).not.toContain('@')

    closeAccounts()
    copyFileSync(`${path}.backup`, path)
    expect(await rows()).toEqual([0, 0, 0])
  })

  it('asks for a new code when the sign-in is older than a day', async () => {
    const cookie = await signedIn('a@example.com')
    const { db } = await openAccounts(getAccountsConfig()!)
    db.prepare('UPDATE session SET createdAt = ?').run(new Date(Date.now() - 2 * 86_400_000).toISOString())
    const res = await call(account, { method: 'DELETE', cookie })
    expect([res.status, res.body]).toEqual([403, { error: 'sign-in-again' }])
    expect(db.prepare('SELECT count(*) AS n FROM user').get()!.n).toBe(1)
  })
})
