import { beforeEach, describe, expect, it, vi } from 'vitest'

const axiosMock = vi.fn()
vi.mock('axios', () => ({
  default: Object.assign((...a: unknown[]) => axiosMock(...a), { isAxiosError: () => false }),
  isAxiosError: () => false,
}))

import handler from '@/pages/api/exchanges/kraken/[...endpoint]'
import { resetRateLimits } from '@/lib/server/rateLimit'

const call = async (endpoint: string[], body: Record<string, string>, method = 'POST') => {
  const res = { statusCode: 0, body: undefined as unknown, headers: {} as Record<string, string> }
  const r = {
    status: (c: number) => { res.statusCode = c; return r },
    json: (b: unknown) => { res.body = b; return r },
    end: () => r,
    setHeader: (k: string, v: string) => { res.headers[k] = v },
  }
  const req = { method, query: { endpoint }, body, headers: { 'api-key': 'k', 'api-sign': 's' }, socket: { remoteAddress: '127.0.0.1' } }
  await handler(req as never, r as never)
  return res
}

describe('kraken proxy', () => {
  beforeEach(() => {
    resetRateLimits()
    axiosMock.mockReset()
    axiosMock.mockResolvedValue({ data: { error: [], result: {} } })
  })

  it('forwards read-only endpoints with the signed params, in order', async () => {
    const res = await call(['0', 'private', 'Earn', 'Allocations'], { nonce: '123', hide_zero_allocations: 'true' })
    expect(res.statusCode).toBe(200)
    expect(axiosMock).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://api.kraken.com/0/private/Earn/Allocations',
      data: 'nonce=123&hide_zero_allocations=true',
    }))
  })

  it.each([
    [['0', 'private', 'AddOrder']],
    [['0', 'private', 'Withdraw']],
    [['0', 'private', 'Earn', 'Allocate']],
    [['0', 'private', 'Earn', 'Deallocate']],
  ])('refuses write endpoint %j', async endpoint => {
    const res = await call(endpoint, { nonce: '1' })
    expect(res.statusCode).toBe(404)
    expect(axiosMock).not.toHaveBeenCalled()
  })

  it('accepts base64-like cursors', async () => {
    const res = await call(['0', 'private', 'Earn', 'Strategies'], { nonce: '1', cursor: 'eyJpZCI6IkVTMTIzIn0+/==' })
    expect(res.statusCode).toBe(200)
  })

  it('refuses unknown params and bad nonces', async () => {
    expect((await call(['0', 'private', 'Balance'], { nonce: '1', amount: '10' })).statusCode).toBe(400)
    expect((await call(['0', 'private', 'Balance'], { nonce: 'x' })).statusCode).toBe(400)
    expect((await call(['0', 'private', 'Earn', 'Strategies'], { nonce: '1', cursor: 'a&b' })).statusCode).toBe(400)
    expect((await call(['0', 'private', 'Earn', 'Strategies'], { nonce: '1', asset: 'x'.repeat(65) })).statusCode).toBe(400)
    expect(axiosMock).not.toHaveBeenCalled()
  })
})
