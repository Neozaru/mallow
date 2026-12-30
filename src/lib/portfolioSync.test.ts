import { createHash } from 'node:crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Portfolio } from './portfolio'

/**
 * Saved portfolios (ADR 0024): the browser's sync against the real route, with the database replaced by a map that
 * answers as portfolioStore does (its SQL is tested on PostgreSQL in server/portfolioStore.test.ts).
 */

const database = vi.hoisted(() => ({ rows: new Map<string, { version: number; data: unknown }>(), down: false }))

vi.mock('@/lib/server/portfolioStore', async () => {
  const { DatabaseUnavailable } = await import('@/lib/server/db')
  const open = () => { if (database.down) throw new DatabaseUnavailable('down') }
  return {
    readPortfolio: async (idHash: string) => {
      open()
      const row = database.rows.get(idHash)
      return row ? { ...structuredClone(row.data as object), version: row.version } : null
    },
    writePortfolio: async (idHash: string, version: number, portfolio: Portfolio) => {
      open()
      const saved = database.rows.get(idHash)?.version ?? 0
      const isEmpty = !portfolio.onChainAccounts.length && !portfolio.manualPositions.length
      if (saved !== version && !(isEmpty && saved === 0)) return undefined
      if (isEmpty) { database.rows.delete(idHash); return 0 }
      database.rows.set(idHash, { version: version + 1, data: structuredClone(portfolio) })
      return version + 1
    },
  }
})

import handler from '@/pages/api/portfolio'
import { PORTFOLIO_ID_HEADER } from './portfolio'
import { startPortfolioSync, syncPortfolio } from './portfolioSync'
import { PORTFOLIO_MAX_WALLETS } from './server/limits'
import { RATE_LIMITS } from './server/limits'
import { resetRateLimits } from './server/rateLimit'
import SettingsService from './settingsService'

// Public token contracts, not anyone's wallet.
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const ID = 'ab'.repeat(32)

async function call(method: string, { id = ID, body, ip = '1.2.3.4' }: { id?: string | null; body?: unknown; ip?: string } = {}) {
  const res = { statusCode: 0, body: undefined as unknown, setHeader: vi.fn() } as Record<string, unknown>
  res.status = (code: number) => { res.statusCode = code; return res }
  res.json = (answer: unknown) => { res.body = answer; return res }
  const req = { method, body, query: {}, headers: id === null ? {} : { [PORTFOLIO_ID_HEADER]: id }, socket: { remoteAddress: ip } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return res as { statusCode: number; body: unknown }
}

let requests: { method: string; url: string; id: string; body?: Record<string, unknown> }[]
/** The next answer of a write never reaches the browser. */
let loseAnswer: boolean
let storage: Map<string, string>

const fetchRoute = async (url: string, init: RequestInit) => {
  const id = (init.headers as Record<string, string>)[PORTFOLIO_ID_HEADER]
  const body = init.body ? JSON.parse(init.body as string) : undefined
  requests.push({ method: init.method!, url, id, body })
  const answer = await call(init.method!, { id, body })
  if (loseAnswer && init.method === 'PUT') {
    loseAnswer = false
    throw new Error('connection lost')
  }
  return new Response(JSON.stringify(answer.body), { status: answer.statusCode })
}

const load = () => syncPortfolio({ read: true })
const change = () => syncPortfolio({ read: false })
const state = () => JSON.parse(storage.get('portfolioSync') ?? 'null')
const localWallets = () => SettingsService.getSettings().onChainAccounts.map(account => account.address)
const serverRows = () => [...database.rows.values()]
const serverWallets = () => (serverRows()[0]?.data as Portfolio | undefined)?.onChainAccounts.map(account => account.address)
const wallets = (...addresses: string[]) => addresses.map(address => ({ address, chainType: 'evm' }))

beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  requests = []
  loseAnswer = false
  database.rows.clear()
  database.down = false
  vi.stubGlobal('fetch', vi.fn(fetchRoute))
  resetRateLimits()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('what the browser saves', () => {
  it('creates nothing while nothing is saved', async () => {
    await load()
    SettingsService.setExchangeKeys({ binanceApiKey: 'key', binanceApiSecret: 'secret' })
    await change()
    expect(requests).toEqual([])
    expect(state()).toBeNull()
  })

  it('sends an existing portfolio on the first visit, without the API keys, under the hash of a secret id', async () => {
    storage.set('settings', JSON.stringify({
      apiKeys: { binanceApiKey: 'BINANCE-KEY', binanceApiSecret: 'BINANCE-SECRET' },
      onChainAccounts: [{ address: USDC }], // saved before there was a chainType
    }))
    SettingsService.addManualPosition({ name: 'RealT', usd: 15630.75, apy: 0.09 })
    await load()

    const { id } = state()
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect([...database.rows.keys()]).toEqual([createHash('sha256').update(id).digest('hex')])
    expect(serverRows()[0]).toEqual({ version: 1, data: {
      onChainAccounts: wallets(USDC), manualPositions: SettingsService.getSettings().manualPositions,
    } })
    expect(JSON.stringify([requests, serverRows()])).not.toContain('BINANCE')
    expect(requests.map(request => request.url)).toEqual(['/api/portfolio']) // the id is never in a URL
    // Not in the settings, so not in an export.
    expect(JSON.stringify(SettingsService.getSettings())).not.toContain(id)
  })

  it('on reload, reads the server and keeps what it has', async () => {
    SettingsService.addWallet(USDC)
    await load()
    requests = []
    await load()
    expect(requests.map(request => request.method)).toEqual(['GET'])
    expect(localWallets()).toEqual([USDC])
  })

  it('takes the server copy when the browser lost its own, and when it is newer', async () => {
    SettingsService.addWallet(USDC)
    await load()
    storage.delete('settings')
    const restored = vi.fn()
    const unsubscribe = SettingsService.subscribe(restored)
    await load()
    unsubscribe()
    expect(localWallets()).toEqual([USDC])
    expect(restored).toHaveBeenCalledWith(true)

    SettingsService.setExchangeKeys({ binanceApiKey: 'key' })
    await call('PUT', { id: state().id, body: { version: 1, onChainAccounts: wallets(DAI), manualPositions: [] } })
    await load()
    expect(localWallets()).toEqual([DAI])
    expect(SettingsService.getSettings().apiKeys.binanceApiKey).toBe('key')
  })

  it('writes each change once it is made', async () => {
    const stop = startPortfolioSync()
    SettingsService.addWallet(USDC)
    SettingsService.addWallet(DAI)
    await change()
    expect(serverWallets()).toEqual([USDC, DAI])
    SettingsService.removeWallet(USDC)
    await change()
    expect(serverWallets()).toEqual([DAI])
    stop()
  })

  it('keeps the local copy while the database is down, and sends it later', async () => {
    database.down = true
    SettingsService.addWallet(USDC)
    await load()
    expect(localWallets()).toEqual([USDC])
    expect(serverRows()).toEqual([])
    database.down = false
    await load()
    expect(serverWallets()).toEqual([USDC])

    database.down = true
    SettingsService.addWallet(DAI)
    await change()
    await load()
    expect(localWallets()).toEqual([USDC, DAI])
    database.down = false
    await load()
    expect(serverWallets()).toEqual([USDC, DAI])
  })

  it('sends it again to a server that does not know the id, and never takes "nothing" for the portfolio', async () => {
    SettingsService.addWallet(USDC)
    await load()
    database.rows.clear() // a new database
    await load()
    expect(localWallets()).toEqual([USDC])
    expect(serverWallets()).toEqual([USDC])
  })

  it.each([
    ['an error page', new Response('<html>', { status: 200 })],
    ['another answer', new Response('{}', { status: 200 })],
    ['a server error', new Response('{"portfolio":null}', { status: 500 })],
  ])('changes nothing on %s', async (_, response) => {
    SettingsService.addWallet(USDC)
    await load()
    const before = [...storage]
    vi.stubGlobal('fetch', vi.fn(async () => response))
    await load()
    expect([...storage]).toEqual(before)
  })

  it('writes what the browser holds now over a version written meanwhile', async () => {
    SettingsService.addWallet(USDC)
    await load()
    await call('PUT', { id: state().id, body: { version: 1, onChainAccounts: wallets(DAI), manualPositions: [] } })
    SettingsService.removeWallet(USDC)
    SettingsService.addWallet(DAI)
    SettingsService.addWallet(USDC)
    requests = []
    await change()
    expect(requests.map(request => request.body?.version)).toEqual([1, 2]) // refused, then written
    expect(serverWallets()).toEqual([DAI, USDC])
    expect(state().version).toBe(3)
  })

  it('writes an undone change when the answer of the first write was lost', async () => {
    SettingsService.addWallet(USDC)
    await load()
    loseAnswer = true
    SettingsService.addWallet(DAI)
    await change()
    SettingsService.removeWallet(DAI)
    await load()
    expect(localWallets()).toEqual([USDC])
    expect(serverWallets()).toEqual([USDC])
  })

  it('deletes the portfolio from the server with its last wallet and position, also after a failure', async () => {
    SettingsService.addWallet(USDC)
    SettingsService.addManualPosition({ name: 'RealT', usd: 1, apy: 0 })
    await load()
    database.down = true
    SettingsService.removeWallet(USDC)
    SettingsService.removeManualPosition(SettingsService.getSettings().manualPositions[0].id)
    await change()
    expect(serverRows()).toHaveLength(1)
    database.down = false
    await load()
    expect(serverRows()).toEqual([])
    expect(state()).toBeNull()
    expect(SettingsService.countSources()).toBe(0)
  })

  it('works from local storage when the flag is off: the route answers 404', async () => {
    SettingsService.addWallet(USDC)
    await load()
    vi.stubEnv('FEATURE_REMOTE_SETTINGS', 'off')
    expect((await call('GET')).statusCode).toBe(404)
    expect((await call('PUT', { body: {} })).statusCode).toBe(404)
    SettingsService.addWallet(DAI)
    await load()
    expect(localWallets()).toEqual([USDC, DAI])
    // Back on: what was changed meanwhile is sent, not replaced by the older copy.
    vi.stubEnv('FEATURE_REMOTE_SETTINGS', 'on')
    await load()
    expect(localWallets()).toEqual([USDC, DAI])
    expect(serverWallets()).toEqual([USDC, DAI])
  })
})

describe('GET and PUT /api/portfolio', () => {
  const body = (more: Record<string, unknown> = {}) => ({ version: 0, onChainAccounts: wallets(USDC), manualPositions: [], ...more })

  it('knows nothing of an unknown id', async () => {
    const answer = await call('GET')
    expect(answer).toMatchObject({ statusCode: 200, body: { portfolio: null } })
  })

  it('refuses a write from an old version', async () => {
    expect((await call('PUT', { body: body() })).body).toEqual({ version: 1 })
    expect((await call('PUT', { body: body({ version: 1, onChainAccounts: wallets(DAI) }) })).body).toEqual({ version: 2 })
    for (const version of [0, 1]) {
      const answer = await call('PUT', { body: body({ version }) })
      expect(answer.statusCode).toBe(409)
      expect(answer.body).toEqual({ portfolio: { version: 2, onChainAccounts: wallets(DAI), manualPositions: [] } })
    }
    // Nor an old deletion.
    expect((await call('PUT', { body: body({ version: 1, onChainAccounts: [] }) })).statusCode).toBe(409)
    expect(serverWallets()).toEqual([DAI])
  })

  it('refuses API keys, wherever they are, and stores and logs nothing of them', async () => {
    const logs = ['log', 'info', 'warn', 'error'].map(level => vi.spyOn(console, level as 'log').mockImplementation(() => {}))
    const apiKeys = { binanceApiSecret: 'BINANCE-SECRET' }
    for (const refused of [
      body({ apiKeys }),
      body({ onChainAccounts: [{ ...wallets(USDC)[0], apiKeys }] }),
      body({ manualPositions: [{ id: 'manual-a-0', apiKeys }] }),
      body({ manualPositions: [{ id: 'manual-a-0', metadata: { link: 'x', apiKeys } }] }),
    ]) {
      const answer = await call('PUT', { body: refused })
      expect(answer.statusCode, JSON.stringify(refused)).toBe(400)
      expect(JSON.stringify(answer.body)).not.toContain('BINANCE')
    }
    expect(serverRows()).toEqual([])
    logs.forEach(log => { expect(log).not.toHaveBeenCalled(); log.mockRestore() })
  })

  it('refuses what is not a portfolio, or too big', async () => {
    const position = { id: 'manual-a-0', symbol: 'a' }
    for (const refused of [
      undefined, 'text', [], {}, body({ version: -1 }), body({ version: '0' }), body({ other: 1 }),
      body({ onChainAccounts: [{ address: '0x123', chainType: 'evm' }] }),
      body({ onChainAccounts: [{ address: USDC, chainType: 'solana' }] }),
      body({ onChainAccounts: Array(PORTFOLIO_MAX_WALLETS + 1).fill(wallets(USDC)[0]) }),
      body({ manualPositions: [{ symbol: 'no id' }] }),
      body({ manualPositions: [{ ...position, balanceUsd: '1' }] }),
      body({ manualPositions: [{ ...position, symbol: 'a'.repeat(501) }] }),
      body({ manualPositions: [{ ...position, symbol: 'a\u0000' }] }),
    ]) {
      expect((await call('PUT', { body: refused })).statusCode, JSON.stringify(refused)?.slice(0, 200)).toBe(400)
    }
    for (const id of [null, '', 'short', 'G'.repeat(64)]) {
      expect((await call('GET', { id })).statusCode, String(id)).toBe(400)
    }
    expect((await call('DELETE')).statusCode).toBe(405)
    expect(serverRows()).toEqual([])
  })

  it('answers 503 while the database is down', async () => {
    database.down = true
    expect((await call('GET')).statusCode).toBe(503)
    expect((await call('PUT', { body: body() })).statusCode).toBe(503)
  })

  it('limits each visitor, and more what may add a portfolio', async () => {
    const id = (n: number) => n.toString(16).padStart(64, '0')
    for (let i = 0; i < RATE_LIMITS['portfolio-new']; i++) {
      expect((await call('PUT', { id: id(i), body: body() })).statusCode).toBe(200)
    }
    expect((await call('PUT', { id: id(99), body: body() })).statusCode).toBe(429)
    expect((await call('PUT', { id: id(0), body: body({ version: 1 }) })).statusCode).toBe(200)
    for (let i = 0; i < RATE_LIMITS.portfolio; i++) await call('GET')
    expect((await call('GET')).statusCode).toBe(429)
    expect((await call('GET', { ip: '5.6.7.8' })).statusCode).toBe(200)
  })
})
