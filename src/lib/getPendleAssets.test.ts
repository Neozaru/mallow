import { AxiosError, type AxiosResponse } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import getPendleAssets from './getPendleAssets'

const httpError = (status: number, message: string) =>
  new AxiosError(`Request failed with status code ${status}`, undefined, undefined, undefined,
    { status, data: { message } } as AxiosResponse)

vi.mock('./axiosGetCached', () => ({
  axiosGetCached: async (url: string) => {
    if (url.includes('/v1/100/')) throw httpError(400, 'Unsupported chain id. Must be one of 1, 8453')
    if (url.includes('/v1/8453/')) throw httpError(500, 'Internal server error')
    return { data: { markets: [] } }
  },
}))

describe('getPendleAssets', () => {
  it('reports a failed chain, but not one Pendle has no markets on', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { failures } = await getPendleAssets({ symbols: ['USDC'], chainIds: [1, 100, 8453] })
    expect(failures.map(f => f.chainId)).toEqual([8453])
  })
})
