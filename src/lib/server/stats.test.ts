import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { NextApiRequest, NextApiResponse } from 'next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COUNTER_NAMES, monthsBefore, utcDay } from '@/lib/counters'
import handler from '@/pages/api/stats'
import { RATE_LIMITS } from './limits'
import { resetRateLimits } from './rateLimit'
import { countEvent, statsFile } from './stats'

const ADDRESS = '0x4200000000000000000000000000000000000006'

let dir: string
let file: string
const read = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, number>>

/** Calls the route as Next does, and resolves to the status of the answer. */
async function post(body: unknown, contentType = 'application/json', method = 'POST') {
  let status = 0
  const res = {
    setHeader() {},
    status(code: number) {
      status = code
      return res
    },
    json: () => res,
    end: () => res,
  }
  const req = { method, body, query: {}, headers: { 'content-type': contentType }, socket: { remoteAddress: '10.0.0.1' } }
  await handler(req as unknown as NextApiRequest, res as unknown as NextApiResponse)
  return status
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'stats-'))
  file = path.join(dir, 'stats.json')
  vi.stubEnv('STATS_FILE', file)
  vi.stubEnv('PRIVACY_CONTACT', 'privacy@example.com')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-29T12:00:00Z'))
  resetRateLimits()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('POST /api/stats', () => {
  it('adds 1 to a counter of the day, also for events that arrive together', async () => {
    expect(await Promise.all([post({ event: 'day-new' }), post({ event: 'day-new' }), post({ event: 'month-visit' })]))
      .toEqual([204, 204, 204])
    expect(read()).toEqual({ '2026-12-29': { 'day-new': 2, 'month-visit': 1 } })
  })

  it('refuses anything but one name of the list, and leaves the file as it was', async () => {
    await post({ event: 'day-new' })
    const before = readFileSync(file, 'utf8')
    const bad: [unknown, string?][] = [
      [{ event: ADDRESS }],
      [{ event: 'day-new', address: ADDRESS }],
      [{ event: 'day-new', balance: 1000 }],
      [{ event: `day-new ${ADDRESS}` }],
      [{ event: ['day-new'] }],
      [{ event: 'constructor' }],
      [{}],
      [null],
      [JSON.stringify({ event: 'day-new' }), 'text/plain'],
      [{ event: 'day-new' }, 'application/x-www-form-urlencoded'], // a form of another site
    ]
    for (const [body, contentType] of bad) expect(await post(body, contentType), JSON.stringify(body)).toBe(400)
    expect(await post({ event: 'day-new' }, 'application/json', 'GET')).toBe(405)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('holds only dates, names of the list and whole numbers', async () => {
    for (const event of COUNTER_NAMES) await post({ event })
    for (const [day, counts] of Object.entries(read())) {
      expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      for (const [name, count] of Object.entries(counts)) {
        expect(COUNTER_NAMES).toContain(name)
        expect(Number.isInteger(count)).toBe(true)
      }
    }
    expect(Object.keys(read()['2026-12-29'])).toHaveLength(COUNTER_NAMES.length)
  })

  it.each(['STATS_FILE', 'PRIVACY_CONTACT'])('stores nothing without %s', async setting => {
    vi.stubEnv(setting, '')
    expect(statsFile()).toBeUndefined()
    expect(await post({ event: 'day-new' })).toBe(204)
    expect(existsSync(file)).toBe(false)
  })

  it('is rate limited', async () => {
    for (let i = 0; i < RATE_LIMITS.stats; i++) await post({ event: 'address-check' })
    expect(await post({ event: 'address-check' })).toBe(429)
    expect(read()['2026-12-29']['address-check']).toBe(RATE_LIMITS.stats)
  })

  it.each(['not JSON', '[]', '{"2026-12-29":{"day-new":"1"}}'])('never restarts from 0 a file it cannot read: %s', async content => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    writeFileSync(file, content)
    expect(await post({ event: 'day-new' })).toBe(204) // the app is not told
    expect(readFileSync(file, 'utf8')).toBe(content)
  })

  it('drops days older than 25 months at the next write', async () => {
    writeFileSync(file, JSON.stringify({ '2024-11-28': { 'day-new': 1 }, '2024-11-29': { 'day-new': 2 } }))
    await countEvent(file, 'day-new')
    expect(Object.keys(read())).toEqual(['2024-11-29', '2026-12-29'])
  })
})

describe('deploy/stats.sh', () => {
  it('prints days and months, with the wallets of the dashboards', () => {
    vi.useRealTimers() // jq reads the real clock
    const today = utcDay(new Date())
    const old = monthsBefore(today, 3)
    writeFileSync(file, JSON.stringify({
      [old]: { 'day-new': 7, 'month-visit': 7 },
      [today]: { 'day-new': 40, 'day-returning': 15, 'month-visit': 55, 'month-wallets-1': 40, 'month-wallets-2': 10, 'month-wallets-4-5': 5 },
    }))
    const lines = execFileSync('bash', ['deploy/stats.sh', file], { encoding: 'utf8' }).split('\n').map(line => line.split('\t'))
    expect(lines).toContainEqual([today, '55', '15', '0', '0', '0', '0', '0', '0'])
    expect(lines.map(line => line[0]), 'older than 30 days').not.toContain(old)
    expect(lines).toContainEqual([old.slice(0, 7), '7', '0', '0', '0', '0', '0', '0', '0', '0'])
    // 55 dashboards, at least 40 × 1 + 10 × 2 + 5 × 4 = 80 wallets (ADR 0020, section 5).
    expect(lines).toContainEqual([today.slice(0, 7), '55', '55', '40', '10', '0', '5', '0', '0', '80'])
  })
})
