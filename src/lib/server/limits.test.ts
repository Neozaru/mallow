import { beforeEach, describe, expect, it, vi } from 'vitest'

const runAdapter = vi.fn()
vi.mock('@/adapters/run', () => ({ runAdapter: (...a: unknown[]) => runAdapter(...a) }))
vi.mock('@/adapters/registry', () => ({
  getAdapter: (id: string) => ({ id, staleTimeMs: id === 'short' ? 1000 : undefined }),
}))
vi.mock('@/adapters/context/server', () => ({ createServerContext: () => ({}) }))

import { adapterCacheSize, clearAdapterCache, runAdapterOnServer } from '@/adapters/serverRun'
import { checkRateLimit, rateLimitSize, resetRateLimits } from './rateLimit'
import { RATE_LIMIT_MAX_ENTRIES, RATE_LIMIT_WINDOW_MS } from './limits'

const ok = { opportunities: [] }

describe('adapter cache', () => {
  beforeEach(() => {
    vi.useRealTimers()
    runAdapter.mockReset()
    clearAdapterCache()
  })

  it('reuses the result within the TTL and re-runs after it', async () => {
    vi.useFakeTimers()
    runAdapter.mockResolvedValue(ok)
    await runAdapterOnServer('short' as never)
    await runAdapterOnServer('short' as never)
    expect(runAdapter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1001)
    await runAdapterOnServer('short' as never)
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('does not cache failures', async () => {
    runAdapter.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(ok)
    await expect(runAdapterOnServer('x' as never)).rejects.toThrow('boom')
    expect(adapterCacheSize()).toBe(0)
    await expect(runAdapterOnServer('x' as never)).resolves.toBe(ok)
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('shares one run between concurrent calls', async () => {
    runAdapter.mockResolvedValue(ok)
    await Promise.all([runAdapterOnServer('y' as never), runAdapterOnServer('y' as never)])
    expect(runAdapter).toHaveBeenCalledTimes(1)
  })
})

describe('rate limiter', () => {
  beforeEach(() => resetRateLimits())

  it('rejects after the budget and resets after the window', () => {
    for (let i = 0; i < 3; i++) expect(checkRateLimit('k', 3, 1, 0)).toBe(0)
    expect(checkRateLimit('k', 3, 1, 1000)).toBeGreaterThan(0)
    expect(checkRateLimit('k', 3, 1, RATE_LIMIT_WINDOW_MS)).toBe(0)
  })

  it('weights requests', () => {
    expect(checkRateLimit('w', 10, 6, 0)).toBe(0)
    expect(checkRateLimit('w', 10, 6, 0)).toBeGreaterThan(0)
  })

  it('keeps the map bounded', () => {
    for (let i = 0; i < RATE_LIMIT_MAX_ENTRIES + 50; i++) checkRateLimit(`ip${i}`, 5, 1, i)
    expect(rateLimitSize()).toBeLessThanOrEqual(RATE_LIMIT_MAX_ENTRIES)
  })
})
