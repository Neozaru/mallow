import { describe, expect, it } from 'vitest'
import { adapters } from '@/adapters/registry'
import mallowConfig from '@/mallow.config'
import { coveredDefillamaProjects, defillamaChainNames } from './config'
import { buildReport, clean, parsePools, type LlamaPool } from './discovery'

const pool = (o: Partial<LlamaPool>): LlamaPool => ({
  pool: 'aaaaaaaa-0000-0000-0000-000000000000', chain: 'Ethereum', project: 'newproto', symbol: 'USDC',
  tvlUsd: 20e6, apy: 5, stablecoin: true, ...o,
})
const chainIdByName = new Map([['Ethereum', 1], ['Base', 8453]])
const covered = { ...coveredDefillamaProjects }
const run = (pools: LlamaPool[], protocols = new Map()) =>
  buildReport(pools, protocols, { minPoolTvlUsd: 10e6, maxIssuesPerRun: 3, chainIdByName, covered, now: new Date('2026-12-20T01:37:00Z') })

describe('protocol discovery', () => {
  it('maps every adapter and every enabled chain', () => {
    for (const a of adapters) expect(coveredDefillamaProjects[a.id], a.id).toBeDefined()
    for (const c of mallowConfig.enabledChains) expect(defillamaChainNames[c.id]?.length, c.name).toBeGreaterThan(0)
  })

  it('keeps stablecoin pools on our chains above the threshold, minus covered projects', () => {
    const r = run([
      pool({}),
      pool({ pool: 'b', chain: 'Base', symbol: 'USDT', tvlUsd: 30e6, apy: 7 }),
      pool({ pool: 'c', tvlUsd: 5e6 }), // below threshold
      pool({ pool: 'd', chain: 'Solana' }), // not our chain
      pool({ pool: 'e', stablecoin: false }),
      pool({ pool: 'f', project: 'aave-v3' }), // covered
      pool({ pool: 'g', project: 'other', tvlUsd: 100e6, apy: null }),
    ])
    expect(r.candidates.map(c => c.slug)).toEqual(['other', 'newproto'])
    const c = r.candidates[1]
    expect(c).toMatchObject({ key: 'protocol-candidate:newproto', tvlUsd: 50e6, apyMinPct: 5, apyMaxPct: 7, poolCount: 2, chains: ['Base', 'Ethereum'], assets: ['USDT', 'USDC'] })
    expect(r.candidates[0].apyMinPct).toBeNull()
    expect(c.title).toBe('Protocol candidate: newproto')
    for (const h of ['Category', 'Severity', 'Evidence', 'Affected files / adapters', 'Suggested fix', 'How to verify', 'Source', 'Fingerprint']) {
      expect(c.body).toContain(`### ${h}\n`)
    }
    expect(c.body).toContain('protocol-discovery:protocol-candidate:newproto')
  })

  it('uses the DefiLlama name and cleans external text', () => {
    const r = run([pool({ symbol: 'US`DC <b>@x' })], new Map([['newproto', { slug: 'newproto', name: 'New @Proto <script>', url: 'javascript:alert(1)' }]]))
    expect(r.candidates[0].title).toBe('Protocol candidate: New Proto script')
    expect(r.candidates[0].body).not.toContain('javascript:')
    expect(clean('a\nb`c')).toBe('a bc')
  })

  it('flags covered protocols that are gone or below the threshold', () => {
    const r = run([pool({ project: 'beefy', tvlUsd: 1e6 }), pool({ project: 'aave-v3' })])
    const status = Object.fromEntries(r.covered.map(c => [c.adapter, c.status]))
    expect(status).toMatchObject({ 'beefy': 'below_threshold', 'aave-v3': 'ok', 'morpho': 'gone', 'aave-umbrella': 'not_tracked' })
  })

  it('rejects a pools response in another shape', () => {
    expect(() => parsePools({ status: 'success', data: [] }, 'x')).toThrow(/non-empty/)
    expect(() => parsePools({ data: [{}] }, 'x')).toThrow(/status/)
    expect(() => parsePools({ status: 'success', data: Array(20).fill({ pool: 1 }) }, 'x')).toThrow(/rows without/)
    expect(parsePools({ status: 'success', data: [{ ...pool({}), apy: null, extra: 1 }] }, 'x')).toHaveLength(1)
  })
})
