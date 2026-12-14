/**
 * `npm run check:rpc`: every configured chain must answer eth_chainId with its own id through the
 * Alchemy helper (src/lib/server/rpc.ts). Needs ALCHEMY_API_KEY (.env.local / .env / environment).
 * The URL holds the API key: it is never printed, errors only name the chain.
 */
import { describe, expect, it } from 'vitest'
import mallowConfig from '@/mallow.config'
import { getDedicatedRpcUrl } from './rpc'

describe('Alchemy RPC: eth_chainId per chain', () => {
  it('has ALCHEMY_API_KEY set', () => {
    expect(process.env.ALCHEMY_API_KEY, 'ALCHEMY_API_KEY is not set').toBeTruthy()
  })

  it.each(mallowConfig.enabledChains.map(chain => [chain.name, chain.id] as const))('%s (%i)', async (name, chainId) => {
    const url = getDedicatedRpcUrl(chainId)
    expect(url, `${name}: no dedicated RPC URL (ALCHEMY_API_KEY or alchemySubdomain missing)`).toBeTruthy()
    const subdomain = mallowConfig.chains[chainId]?.alchemySubdomain
    let result: unknown
    try {
      const res = await fetch(url!, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        signal: AbortSignal.timeout(30_000),
      })
      expect(res.ok, `${name} (${subdomain}): HTTP ${res.status}`).toBe(true)
      result = (await res.json()).result
    } catch (error) {
      // Don't rethrow the original error: its message can contain the URL (and the key).
      throw new Error(`${name} (${subdomain}): request failed (${(error as Error).name}: ${(error as Error).message.replace(url!, '<url>')})`)
    }
    expect(Number(result), `${name} (${subdomain}): eth_chainId answered ${String(result)}`).toBe(chainId)
  }, 60_000)
})
