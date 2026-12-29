import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The schedule of the background refresh (ADR 0022), without sources or a database.
const refreshSaved = vi.fn<(id: string) => Promise<boolean>>()
vi.mock('@/adapters/savedRun', () => ({ refreshSaved: (id: string) => refreshSaved(id) }))
vi.mock('@/adapters/registry', () => ({
  adapters: [{ id: 'late', dependsOn: ['b'] }, { id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }],
}))

import {
  OPPORTUNITIES_REFRESH_CONCURRENCY, OPPORTUNITIES_REFRESH_INTERVAL_MS, OPPORTUNITIES_REFRESH_STAGGER_MS, OPPORTUNITIES_RETRY_MS,
} from './limits'
import { startOpportunityRefresh, stopOpportunityRefresh } from './opportunityRefresh'

const called = () => refreshSaved.mock.calls.map(([id]) => id)
const START = 10 * OPPORTUNITIES_REFRESH_STAGGER_MS

describe('background refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv('DATABASE_URL', 'postgres://unused/unused')
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    refreshSaved.mockReset().mockResolvedValue(true)
  })
  afterEach(() => {
    stopOpportunityRefresh()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('refreshes every adapter at start, one after the other, dependencies first', async () => {
    expect(startOpportunityRefresh()).toBe(true)
    expect(startOpportunityRefresh()).toBe(false) // once
    await vi.advanceTimersByTimeAsync(0)
    expect(called()).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(START)
    expect(called()).toEqual(['a', 'b', 'c', 'd', 'e', 'late'])
  })

  it('refreshes a few at a time', async () => {
    const done: (() => void)[] = []
    refreshSaved.mockImplementation(() => new Promise(resolve => done.push(() => resolve(true))))
    startOpportunityRefresh()
    await vi.advanceTimersByTimeAsync(START)
    expect(refreshSaved).toHaveBeenCalledTimes(OPPORTUNITIES_REFRESH_CONCURRENCY)
    done[0]()
    await vi.advanceTimersByTimeAsync(0)
    expect(refreshSaved).toHaveBeenCalledTimes(OPPORTUNITIES_REFRESH_CONCURRENCY + 1)
  })

  it('comes back about an hour later, sooner after a failure or a partial result, and one failure stops nothing', async () => {
    refreshSaved.mockImplementation(async id => {
      if (id === 'a') throw new Error('source down')
      return id !== 'b' // partial
    })
    startOpportunityRefresh()
    await vi.advanceTimersByTimeAsync(START)
    expect(refreshSaved).toHaveBeenCalledTimes(6)
    refreshSaved.mockClear()
    await vi.advanceTimersByTimeAsync(OPPORTUNITIES_RETRY_MS * 1.1)
    expect(called().sort()).toEqual(['a', 'b']) // in either order: their waits differ by up to 20 %
    refreshSaved.mockClear()
    await vi.advanceTimersByTimeAsync(OPPORTUNITIES_REFRESH_INTERVAL_MS * 1.1)
    expect(new Set(called())).toEqual(new Set(['a', 'b', 'c', 'd', 'e', 'late']))
    expect(called().filter(id => id === 'c')).toHaveLength(1)
  })

  it('does not start without a database', () => {
    vi.stubEnv('DATABASE_URL', '')
    expect(startOpportunityRefresh()).toBe(false)
  })
})
