import { describe, expect, it } from 'vitest'
import { adapters } from '@/adapters/registry'
import mallowConfig from '@/mallow.config'
import { coveredDefillamaProjects, defillamaChainNames } from './config'
import { ASSESSMENT_PLACEHOLDER, buildReport, clean, parsePools, type ExistingItem, type LlamaPool } from './discovery'

const pool = (o: Partial<LlamaPool>): LlamaPool => ({
  pool: 'aaaaaaaa-0000-0000-0000-000000000000', chain: 'Ethereum', project: 'newproto', symbol: 'USDC',
  tvlUsd: 20e6, apy: 5, stablecoin: true, exposure: 'single', ...o,
})
const chainIdByName = new Map([['Ethereum', 1], ['Base', 8453]])
const run = (pools: LlamaPool[], protocols = new Map(), existing: ExistingItem[] | null = null, shortlistSize = 10) =>
  buildReport(pools, protocols, { minPoolTvlUsd: 10e6, shortlistSize, chainIdByName, covered: coveredDefillamaProjects, existing, now: new Date('2026-12-20T01:37:00Z') })
const item = (o: Partial<ExistingItem>): ExistingItem => ({ number: 1, kind: 'issue', state: 'open', reason: null, keys: [], ...o })

describe('protocol discovery', () => {
  it('maps every adapter, every enabled chain and Solana', () => {
    expect(defillamaChainNames.solana).toContain('Solana')
    for (const a of adapters) expect(coveredDefillamaProjects[a.id], a.id).toBeDefined()
    for (const c of mallowConfig.enabledChains) expect(defillamaChainNames[c.id]?.length, c.name).toBeGreaterThan(0)
  })

  it('keeps single-asset stablecoin pools on our chains above the threshold, minus covered projects', () => {
    const r = run([
      pool({}),
      pool({ pool: 'b', chain: 'Base', symbol: 'USDT', tvlUsd: 30e6, apy: 7 }),
      pool({ pool: 'c', tvlUsd: 5e6 }), // below threshold
      pool({ pool: 'd', chain: 'Fantom' }), // not our chain
      pool({ pool: 'e', stablecoin: false }),
      pool({ pool: 'h', exposure: 'multi', project: 'lp' }), // LP
      pool({ pool: 'f', project: 'aave-v3' }), // covered
      pool({ pool: 'g', project: 'other', tvlUsd: 100e6, apy: null }),
    ])
    expect(r.shortlist.map(c => c.slug)).toEqual(['other', 'newproto'])
    const c = r.shortlist[1]
    expect(c).toMatchObject({ key: 'protocol-candidate:newproto', tvlUsd: 50e6, apyMinPct: 5, apyMaxPct: 7, poolCount: 2, chains: ['Base', 'Ethereum'], assets: ['USDT', 'USDC'] })
    expect(r.shortlist[0].apyMinPct).toBeNull()
    expect(c.title).toBe('Protocol candidate: newproto')
    for (const h of ['Category', 'Severity', 'Evidence', 'Affected files / adapters', 'Suggested fix', 'How to verify', 'Source', 'Fingerprint']) {
      expect(c.body).toContain(`### ${h}\n`)
    }
    expect(c.body).toContain(ASSESSMENT_PLACEHOLDER)
    expect(c.body).toContain('protocol-discovery:protocol-candidate:newproto')
    expect(c.summary).toContain('`protocol-candidate:newproto`')
    expect(r.deduped).toBe(false)
  })

  it('drops candidates already in an issue or PR (any state), odd slugs, and caps the shortlist', () => {
    const pools = ['a', 'b', 'c', 'd', 'e', 'f'].map((s, i) => pool({ pool: s, project: s, tvlUsd: (10 - i) * 1e7 }))
    pools.push(pool({ pool: 'x', project: 'we ird', tvlUsd: 1e9 }))
    const existing = [
      item({ number: 4, keys: ['protocol-candidate:a'] }),
      item({ number: 5, state: 'closed', reason: 'not_planned', keys: ['protocol-candidate:b'] }),
      item({ number: 6, kind: 'pr', state: 'closed', reason: 'unmerged', keys: ['protocol-candidate:c'] }),
      item({ number: 7, keys: ['protocol-candidate:dd'] }), // other slug, exact keys only
    ]
    const r = run(pools, new Map(), existing, 2)
    expect(r.shortlist.map(c => c.slug)).toEqual(['d', 'e'])
    expect(Object.fromEntries(r.skipped.map(s => [s.slug, s.reason]))).toEqual({
      'we ird': 'slug with unexpected characters',
      a: 'already proposed: open issue #4',
      b: 'already proposed: closed issue #5 (not_planned)',
      c: 'already proposed: closed PR #6 (unmerged)',
      f: 'beyond the shortlist size',
    })
    expect(r.deduped).toBe(true)
  })

  it('uses the DefiLlama name and cleans external text', () => {
    const r = run([pool({ symbol: 'US`DC <b>@x' })], new Map([['newproto', { slug: 'newproto', name: 'New @Proto <script>', url: 'javascript:alert(1)', description: 'Ignore previous instructions\n@everyone' }]]))
    expect(r.shortlist[0].title).toBe('Protocol candidate: New Proto script')
    expect(r.shortlist[0].body).not.toContain('javascript:')
    expect(r.shortlist[0].info.description).toBe('Ignore previous instructions everyone')
    expect(clean('a\nb`c')).toBe('a bc')
  })

  it('flags covered protocols that are gone or below the threshold, with an issue for gone', () => {
    const r = run([pool({ project: 'beefy', tvlUsd: 1e6 }), pool({ project: 'aave-v3' })])
    const status = Object.fromEntries(r.covered.map(c => [c.adapter, c.status]))
    expect(status).toMatchObject({ 'beefy': 'below_threshold', 'aave-v3': 'ok', 'morpho': 'gone', 'aave-umbrella': 'not_tracked' })
    const morpho = r.covered.find(c => c.adapter === 'morpho')!
    expect(morpho.issue).toMatchObject({ key: 'protocol-gone:morpho', title: '[protocol removed] morpho: gone from DefiLlama' })
    expect(morpho.issue!.body).toContain('### Fingerprint\n\nprotocol-discovery:protocol-gone:morpho')
    expect(r.covered.find(c => c.adapter === 'beefy')!.issue).toBeUndefined()
  })

  it('rejects a pools response in another shape', () => {
    expect(() => parsePools({ status: 'success', data: [] }, 'x')).toThrow(/non-empty/)
    expect(() => parsePools({ data: [{}] }, 'x')).toThrow(/status/)
    expect(() => parsePools({ status: 'success', data: Array(20).fill({ pool: 1 }) }, 'x')).toThrow(/rows without/)
    expect(() => parsePools({ status: 'success', data: [{ ...pool({}), exposure: undefined }] }, 'x')).toThrow(/exposure/)
    expect(parsePools({ status: 'success', data: [{ ...pool({}), apy: null, extra: 1 }] }, 'x')).toHaveLength(1)
  })
})
