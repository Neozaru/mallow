import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { walletRange } from './counters'
import { countAddressCheck, countTab, countVisit, countWallets, isOptedOut, setOptedOut } from './countersClient'

const sent = vi.fn()
let storage: Map<string, string>
let dataset: { counters?: string }

/** What was sent since the last call. */
const events = () => sent.mock.calls.splice(0).map(([, init]) => (JSON.parse(init.body) as { event: string }).event)
const on = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00Z`))

beforeEach(() => {
  storage = new Map()
  dataset = { counters: 'on' }
  vi.stubGlobal('document', { documentElement: { dataset } })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  })
  vi.stubGlobal('fetch', sent.mockReset().mockResolvedValue({}))
  vi.useFakeTimers({ toFake: ['Date'] })
  on('2026-12-29')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('usage counters in the browser', () => {
  it('sends a visit once a day and once a month, new then returning', () => {
    countVisit()
    countVisit()
    expect(events()).toEqual(['day-new', 'month-visit'])
    on('2026-12-30')
    countVisit()
    countVisit()
    expect(events()).toEqual(['day-returning'])
    on('2027-01-01')
    countVisit()
    expect(events()).toEqual(['day-returning', 'month-visit'])
  })

  it('starts over 13 months after the first visit, which new visits don\'t renew', () => {
    countVisit()
    on('2027-08-01')
    countVisit()
    events()
    on('2028-01-28')
    countVisit()
    expect(events()).toEqual(['day-returning', 'month-visit'])
    on('2028-01-29')
    countVisit()
    expect(events()).toEqual(['day-new', 'month-visit'])
  })

  it('sends the wallets of the first Dashboard of the day and of the month', () => {
    countWallets(0)
    expect(events()).toEqual([])
    countWallets(2)
    countWallets(7)
    expect(events()).toEqual(['day-wallets-2', 'month-wallets-2'])
    on('2026-12-30')
    countWallets(7)
    expect(events()).toEqual(['day-wallets-6-10'])
  })

  it('sends each tab once a day, and each address check', () => {
    countTab('explore', 'stocks')
    countTab('explore', 'stocks')
    countTab('dashboard', 'stocks')
    countAddressCheck()
    countAddressCheck()
    expect(events()).toEqual(['day-explore-stocks', 'day-dashboard-stocks', 'address-check', 'address-check'])
    // Nothing sent before the visit makes it a returning one.
    countVisit()
    expect(events()).toContain('day-new')
  })

  it('sends the name alone, without the page address or cookies', () => {
    countAddressCheck()
    expect(sent).toHaveBeenCalledWith('/api/stats', expect.objectContaining({
      method: 'POST', body: '{"event":"address-check"}', referrerPolicy: 'no-referrer', credentials: 'omit',
    }))
  })

  it('keeps and sends nothing when the counters are off', () => {
    delete dataset.counters
    countVisit()
    countWallets(1)
    countTab('explore', 'stable')
    countAddressCheck()
    expect(sent).not.toHaveBeenCalled()
    expect([...storage]).toEqual([])
  })

  it('"Don\'t count me" is remembered, and forgets what was kept', () => {
    countVisit()
    events()
    setOptedOut(true)
    expect(isOptedOut()).toBe(true)
    expect([...storage.keys()]).toEqual(['mallow-no-count'])
    on('2027-03-01')
    countVisit()
    countAddressCheck()
    expect(events()).toEqual([])
    setOptedOut(false)
    countAddressCheck()
    expect(events()).toEqual(['address-check'])
  })

  it('counts nothing and throws nothing without storage', () => {
    const blocked = () => { throw new Error('blocked') }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked })
    expect(() => [countVisit(), setOptedOut(true), isOptedOut()]).not.toThrow()
    expect(sent).not.toHaveBeenCalled()
  })

  it('puts wallet counts in ranges', () => {
    expect([1, 2, 3, 4, 5, 6, 10, 11, 40].map(walletRange)).toEqual(['1', '2', '3', '4-5', '4-5', '6-10', '6-10', '11+', '11+'])
  })
})
