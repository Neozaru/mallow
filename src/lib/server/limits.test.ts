import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runAdapter = vi.fn()
vi.mock('@/adapters/run', () => ({ runAdapter: (...a: unknown[]) => runAdapter(...a) }))
vi.mock('@/adapters/registry', () => ({
  getAdapter: (id: string) => ({
    id,
    sources: [],
    staleTimeMs: id === 'short' ? 1000 : id === 'long' ? 3_600_000 : undefined,
    dependsOn: id === 'withdep' ? ['dep'] : undefined,
  }),
}))
const multicall = vi.fn()
vi.mock('@/adapters/context/server', () => ({
  createServerContext: () => ({}),
  getServerClient: () => ({ multicall }),
}))

import { adapterCacheSize, clearAdapterCache, runAdapterOnServer } from '@/adapters/serverRun'
import { balancesCacheKey, clearBalancesCache, getChainBalances } from './balancesCache'
import { checkRequest, getClientIp, normalizeIp, resetRateLimits } from './rateLimit'
import { ADAPTER_CACHE_TTL_MS, FORCE_RATE_LIMITS, RATE_LIMITS, SHORT_CACHE_TTL_MS, BALANCES_CACHE_TTL_MS } from './limits'

const ok = { opportunities: [], partialFailures: [] }
const partial = { opportunities: [], partialFailures: [{ chainId: 1, error: new Error('x') }] }
const id = (s: string) => s as never

/**
 * lru-cache times entries with performance.now() (on the object it captured at import), which fake
 * timers don't move: make it follow the faked Date. A start of 0 means "no TTL" for lru-cache.
 */
function useFakeClock() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.advanceTimersByTime(1000)
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
}
function useRealClock() {
  vi.useRealTimers()
  vi.restoreAllMocks()
}

describe('adapter cache', () => {
  beforeEach(() => {
    useFakeClock()
    runAdapter.mockReset()
    clearAdapterCache()
  })
  afterEach(useRealClock)

  it('reuses the result within the default TTL (10 min) and re-runs after it', async () => {
    runAdapter.mockResolvedValue(ok)
    const first = await runAdapterOnServer(id('a'))
    const second = await runAdapterOnServer(id('a'))
    expect(second).toBe(first)
    expect(runAdapter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(ADAPTER_CACHE_TTL_MS - 1)
    await runAdapterOnServer(id('a'))
    expect(runAdapter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2)
    await runAdapterOnServer(id('a'))
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('uses min(staleTimeMs, default): shorter wins, longer does not', async () => {
    runAdapter.mockResolvedValue(ok)
    await runAdapterOnServer(id('short'))
    vi.advanceTimersByTime(1001)
    await runAdapterOnServer(id('short'))
    expect(runAdapter).toHaveBeenCalledTimes(2)

    runAdapter.mockClear()
    await runAdapterOnServer(id('long'))
    vi.advanceTimersByTime(ADAPTER_CACHE_TTL_MS + 1)
    await runAdapterOnServer(id('long'))
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('force bypasses the cache and stores the fresh result', async () => {
    runAdapter.mockResolvedValueOnce(ok).mockResolvedValueOnce({ ...ok, marker: 2 })
    await runAdapterOnServer(id('f'))
    const forced = await runAdapterOnServer(id('f'), { force: true })
    expect(runAdapter).toHaveBeenCalledTimes(2)
    expect(await runAdapterOnServer(id('f'))).toBe(forced)
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('gives results with partialFailures a 10 s TTL', async () => {
    runAdapter.mockResolvedValue(partial)
    await runAdapterOnServer(id('p'))
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS - 1)
    await runAdapterOnServer(id('p'))
    expect(runAdapter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2)
    await runAdapterOnServer(id('p'))
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('gives a 10 s TTL when a dependency failed (fallback used)', async () => {
    runAdapter.mockImplementation(async (_a, _ctx, getDep) => {
      try { await getDep('dep') } catch { /* runAdapter swallows it too */ }
      return ok
    })
    // 'dep' itself fails: runAdapter mock for it is the same function, so make the dep reject.
    runAdapter.mockImplementationOnce(async (_a, _ctx, getDep) => {
      try { await getDep('dep') } catch { /* fallback */ }
      return ok
    }).mockRejectedValueOnce(new Error('dep down'))
    await runAdapterOnServer(id('withdep'))
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS + 1)
    runAdapter.mockResolvedValue(ok)
    await runAdapterOnServer(id('withdep'))
    expect(runAdapter.mock.calls.filter(([a]) => a.id === 'withdep')).toHaveLength(2)
  })

  it('does not cache failures', async () => {
    runAdapter.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(ok)
    await expect(runAdapterOnServer(id('x'))).rejects.toThrow('boom')
    expect(adapterCacheSize()).toBe(0)
    await expect(runAdapterOnServer(id('x'))).resolves.toMatchObject({ result: ok })
    expect(runAdapter).toHaveBeenCalledTimes(2)
  })

  it('shares one run between concurrent calls', async () => {
    runAdapter.mockResolvedValue(ok)
    await Promise.all([runAdapterOnServer(id('y')), runAdapterOnServer(id('y'))])
    expect(runAdapter).toHaveBeenCalledTimes(1)
  })
})

describe('balances cache', () => {
  const A = '0x00000000000000000000000000000000000000aa'
  const B = '0x00000000000000000000000000000000000000bb'
  const T1 = '0x0000000000000000000000000000000000000001'
  const T2 = '0x0000000000000000000000000000000000000002'
  const success = (n: number) => ({ status: 'success', result: BigInt(n) })

  beforeEach(() => {
    useFakeClock()
    multicall.mockReset()
    clearBalancesCache()
  })
  afterEach(useRealClock)

  it('keys on chain, sorted accounts and sorted tokens (case-insensitive)', () => {
    expect(balancesCacheKey(1, [A, B], [T1, T2])).toBe(balancesCacheKey(1, [B.toUpperCase().replace('0X', '0x'), A], [T2, T1]))
    expect(balancesCacheKey(1, [A], [T1])).not.toBe(balancesCacheKey(10, [A], [T1]))
    expect(balancesCacheKey(1, [A], [T1])).not.toBe(balancesCacheKey(1, [A], [T1, T2]))
  })

  it('hits within 60 s, expires after, and force bypasses', async () => {
    multicall.mockResolvedValue([success(5)])
    await getChainBalances(1, [A], [T1])
    await getChainBalances(1, [A], [T1])
    expect(multicall).toHaveBeenCalledTimes(1)
    await getChainBalances(1, [A], [T1], { force: true })
    expect(multicall).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(BALANCES_CACHE_TTL_MS + 1)
    await getChainBalances(1, [A], [T1])
    expect(multicall).toHaveBeenCalledTimes(3)
  })

  it('same set in another order is a hit', async () => {
    multicall.mockResolvedValue([success(1), success(2)])
    await getChainBalances(1, [A], [T1, T2])
    await getChainBalances(1, [A], [T2, T1])
    expect(multicall).toHaveBeenCalledTimes(1)
  })

  it('uses a 10 s TTL on partial failure and never caches a thrown read', async () => {
    multicall.mockResolvedValue([success(1), { status: 'failure', error: new Error('x') }])
    const { balances } = await getChainBalances(1, [A], [T1, T2])
    expect(balances.get(`${A}|${T2}`)).toEqual({ status: 'failure', balance: '0' })
    vi.advanceTimersByTime(SHORT_CACHE_TTL_MS + 1)
    await getChainBalances(1, [A], [T1, T2])
    expect(multicall).toHaveBeenCalledTimes(2)

    clearBalancesCache()
    multicall.mockReset()
    multicall.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([success(1)])
    await expect(getChainBalances(1, [A], [T1])).rejects.toThrow('down')
    await expect(getChainBalances(1, [A], [T1])).resolves.toBeDefined()
  })
})

describe('client IP', () => {
  const req = (remoteAddress: string, forwarded?: string) =>
    ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress } }) as never
  afterEach(() => vi.unstubAllEnvs())

  it('uses the socket address and ignores x-forwarded-for without TRUST_PROXY', () => {
    vi.stubEnv('TRUST_PROXY', '')
    expect(getClientIp(req('203.0.113.9', '1.2.3.4'))).toBe('203.0.113.9')
    expect(getClientIp(req('203.0.113.9', '5.6.7.8'))).toBe('203.0.113.9')
  })

  it('reads the LAST x-forwarded-for entry when TRUST_PROXY is set', () => {
    vi.stubEnv('TRUST_PROXY', '1')
    expect(getClientIp(req('10.0.0.1', '6.6.6.6, 198.51.100.7'))).toBe('198.51.100.7')
    expect(getClientIp(req('10.0.0.1'))).toBe('10.0.0.1')
  })

  it('groups IPv6 by /64 and unwraps IPv4-mapped addresses', () => {
    expect(normalizeIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(normalizeIp('2001:db8:1:2::1'))
    expect(normalizeIp('2001:db8:1:2::1')).not.toBe(normalizeIp('2001:db8:1:3::1'))
    expect(normalizeIp('::1')).toBe('0000:0000:0000:0000::/64')
    expect(normalizeIp('::ffff:203.0.113.9')).toBe('203.0.113.9')
  })
})

describe('rate limiter', () => {
  const req = (remoteAddress: string, force = false, forwarded?: string) =>
    ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress }, query: force ? { force: '1' } : {} }) as never
  beforeEach(() => resetRateLimits())

  it('rejects after the budget with a Retry-After, per IP', async () => {
    for (let i = 0; i < RATE_LIMITS['allowance']; i++) expect(await checkRequest(req('1.1.1.1'), 'allowance')).toBe(0)
    expect(await checkRequest(req('1.1.1.1'), 'allowance')).toBeGreaterThan(0)
    expect(await checkRequest(req('2.2.2.2'), 'allowance')).toBe(0)
  })

  it('weights requests and caps one heavier than the budget', async () => {
    expect(await checkRequest(req('1.1.1.1'), 'balances', RATE_LIMITS.balances - 1)).toBe(0)
    expect(await checkRequest(req('1.1.1.1'), 'balances', 5)).toBeGreaterThan(0)
    expect(await checkRequest(req('3.3.3.3'), 'balances', RATE_LIMITS.balances * 10)).toBe(0)
  })

  it('has a stricter separate budget for force=1', async () => {
    for (let i = 0; i < FORCE_RATE_LIMITS.adapters; i++) expect(await checkRequest(req('1.1.1.1', true), 'adapters')).toBe(0)
    expect(await checkRequest(req('1.1.1.1', true), 'adapters')).toBeGreaterThan(0)
    expect(await checkRequest(req('1.1.1.1'), 'adapters')).toBe(0)
  })

  it('a spoofed x-forwarded-for does not change the key without TRUST_PROXY', async () => {
    for (let i = 0; i < RATE_LIMITS['swap-quote']; i++) await checkRequest(req('1.1.1.1', false, `9.9.9.${i}`), 'swap-quote')
    expect(await checkRequest(req('1.1.1.1', false, '8.8.8.8'), 'swap-quote')).toBeGreaterThan(0)
  })
})
