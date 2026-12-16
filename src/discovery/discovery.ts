import { assertShape } from '@/adapters/errors'
import type { AdapterId } from '@/adapters/types'

/** One row of DefiLlama yields /pools. Only the fields discovery reads. `apy` is in percent. */
export type LlamaPool = {
  pool: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd: number;
  apy: number | null;
  stablecoin: boolean;
}

/** One row of DefiLlama /protocols (enrichment only, every field optional). */
export type LlamaProtocol = {
  slug?: string;
  name?: string;
  url?: string;
  category?: string;
  audits?: string;
  audit_links?: string[] | null;
  listedAt?: number | null;
  parentProtocol?: string | null;
  forkedFrom?: string[] | null;
}

export type DiscoveryOptions = {
  minPoolTvlUsd: number;
  /** DefiLlama chain name → chain id, for the enabled chains only. */
  chainIdByName: Map<string, number>;
  covered: Record<AdapterId, string[]>;
}

export type Candidate = {
  slug: string;
  name: string;
  /** Dedupe key, also inside the issue body. */
  key: string;
  tvlUsd: number;
  /** Percent, from DefiLlama `apy` (base + reward). */
  apyMinPct: number | null;
  apyMaxPct: number | null;
  chains: string[];
  assets: string[];
  poolCount: number;
  pools: { id: string; chain: string; symbol: string; tvlUsd: number; apyPct: number | null }[];
  protocol?: LlamaProtocol;
}

export type CoveredStatus = {
  adapter: AdapterId;
  slugs: string[];
  /** Stablecoin TVL on enabled chains, pools at or above the threshold. */
  tvlUsd: number;
  poolCount: number;
  status: 'ok' | 'below_threshold' | 'gone' | 'not_tracked';
}

export type DiscoveryReport = {
  generatedAt: string;
  minPoolTvlUsd: number;
  maxIssuesPerRun: number;
  poolsTotal: number;
  poolsKept: number;
  candidates: (Candidate & { title: string; body: string })[];
  covered: CoveredStatus[];
  protocolsLoaded: boolean;
}

const POOL_ID = /^[A-Za-z0-9-]{1,80}$/

export function candidateKey(slug: string): string {
  return `protocol-candidate:${slug}`
}

/** Validate the /pools response. Throws schema_changed when the shape is not what we read. */
export function parsePools(json: unknown, source: string): LlamaPool[] {
  const data = (json as { status?: unknown; data?: unknown })?.data
  assertShape((json as { status?: unknown })?.status === 'success', 'DefiLlama pools: status is not "success"', source)
  assertShape(Array.isArray(data) && data.length > 0, 'DefiLlama pools: `data` is not a non-empty array', source)
  const pools: LlamaPool[] = []
  let invalid = 0
  for (const row of data as Record<string, unknown>[]) {
    const ok = row && typeof row.pool === 'string' && typeof row.chain === 'string' && typeof row.project === 'string' &&
      typeof row.symbol === 'string' && typeof row.tvlUsd === 'number' && typeof row.stablecoin === 'boolean' &&
      (row.apy === null || row.apy === undefined || typeof row.apy === 'number')
    if (!ok) { invalid++; continue }
    pools.push({
      pool: row.pool as string,
      chain: row.chain as string,
      project: row.project as string,
      symbol: row.symbol as string,
      tvlUsd: row.tvlUsd as number,
      apy: Number.isFinite(row.apy) ? row.apy as number : null,
      stablecoin: row.stablecoin as boolean,
    })
  }
  // A few odd rows are normal; many means the schema moved.
  assertShape(invalid <= Math.max(10, data.length * 0.01), `DefiLlama pools: ${invalid}/${data.length} rows without pool/chain/project/symbol/tvlUsd/stablecoin`, source)
  return pools
}

/** Index /protocols by slug. Never throws: a bad response just means no enrichment. */
export function indexProtocols(json: unknown): Map<string, LlamaProtocol> {
  const map = new Map<string, LlamaProtocol>()
  if (!Array.isArray(json)) return map
  for (const p of json as LlamaProtocol[]) {
    if (p && typeof p.slug === 'string') map.set(p.slug, p)
  }
  return map
}

export function discover(pools: LlamaPool[], protocols: Map<string, LlamaProtocol>, opts: DiscoveryOptions) {
  const coveredSlugs = new Set(Object.values(opts.covered).flat())
  const onOurChains = pools.filter(p => p.stablecoin && opts.chainIdByName.has(p.chain))
  const kept = onOurChains.filter(p => p.tvlUsd >= opts.minPoolTvlUsd)

  const bySlug = new Map<string, LlamaPool[]>()
  for (const p of kept) {
    if (coveredSlugs.has(p.project)) continue
    const list = bySlug.get(p.project) ?? []
    list.push(p)
    bySlug.set(p.project, list)
  }

  const candidates: Candidate[] = [...bySlug.entries()].map(([slug, list]) => {
    const sorted = [...list].sort((a, b) => b.tvlUsd - a.tvlUsd)
    const apys = list.map(p => p.apy).filter((a): a is number => a !== null)
    const protocol = protocols.get(slug)
    return {
      slug,
      name: clean(protocol?.name) || slug,
      key: candidateKey(slug),
      tvlUsd: list.reduce((s, p) => s + p.tvlUsd, 0),
      apyMinPct: apys.length ? Math.min(...apys) : null,
      apyMaxPct: apys.length ? Math.max(...apys) : null,
      chains: [...new Set(sorted.map(p => p.chain))],
      assets: [...new Set(sorted.map(p => clean(p.symbol)))],
      poolCount: list.length,
      pools: sorted.map(p => ({ id: p.pool, chain: p.chain, symbol: clean(p.symbol), tvlUsd: p.tvlUsd, apyPct: p.apy })),
      protocol,
    }
  }).sort((a, b) => b.tvlUsd - a.tvlUsd)

  const allSlugs = new Set(pools.map(p => p.project))
  const covered: CoveredStatus[] = (Object.entries(opts.covered) as [AdapterId, string[]][]).map(([adapter, slugs]) => {
    const mine = kept.filter(p => slugs.includes(p.project))
    const tvlUsd = mine.reduce((s, p) => s + p.tvlUsd, 0)
    const status: CoveredStatus['status'] = slugs.length === 0 ? 'not_tracked'
      : !slugs.some(s => allSlugs.has(s)) ? 'gone'
        : mine.length === 0 ? 'below_threshold'
          : 'ok'
    return { adapter, slugs, tvlUsd, poolCount: mine.length, status }
  })

  return { candidates, covered, poolsKept: kept.length }
}

// --- Issue text ------------------------------------------------------------------------------------

/** External text going into a public issue: one line, no markdown/HTML/mention characters. */
export function clean(s: unknown, max = 80): string {
  if (typeof s !== 'string') return ''
  return s.replace(/[\u0000-\u001f]/g, ' ').replace(/[`<>@[\]|*_\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function safeUrl(u: unknown): string | null {
  if (typeof u !== 'string') return null
  try {
    const url = new URL(u)
    if (url.protocol !== 'https:') return null
    return url.toString().replace(/[\s<>()`]/g, '')
  } catch {
    return null
  }
}

export function formatUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  return `$${Math.round(n).toLocaleString('en-US')}`
}

export function formatPct(n: number | null): string {
  return n === null ? 'n/a' : `${n.toFixed(2)} %`
}

export function candidateTitle(c: Candidate): string {
  return `Protocol candidate: ${c.name}`
}

export function candidateBody(c: Candidate, opts: { minPoolTvlUsd: number; runUrl?: string; date: string }): string {
  const p = c.protocol
  const slug = encodeURIComponent(c.slug)
  const site = safeUrl(p?.url)
  const audits = (p?.audit_links ?? []).map(safeUrl).filter((u): u is string => !!u).slice(0, 5)
  const topPools = c.pools.slice(0, 10)
  const lines = [
    '### Category', '', 'protocol new', '',
    '### Severity', '', 'medium', '',
    '### Evidence', '',
    '```text',
    `DefiLlama yields, ${opts.date}: stablecoin pools of "${c.slug}" on mallow chains, each ≥ ${formatUsd(opts.minPoolTvlUsd)} TVL`,
    `TVL (sum):  ${formatUsd(c.tvlUsd)}`,
    `APY range:  ${formatPct(c.apyMinPct)} to ${formatPct(c.apyMaxPct)} (DefiLlama apy, base + reward, percent)`,
    `Pools:      ${c.poolCount}`,
    `Chains:     ${c.chains.join(', ')}`,
    `Assets:     ${c.assets.slice(0, 20).join(', ')}${c.assets.length > 20 ? ', …' : ''}`,
    '```',
    '',
    '| pool | chain | asset | TVL | APY |',
    '|---|---|---|---|---|',
    ...topPools.map(pool => `| ${POOL_ID.test(pool.id) ? `[${pool.id.slice(0, 8)}](https://defillama.com/yields/pool/${pool.id})` : 'n/a'} | ${clean(pool.chain)} | ${pool.symbol} | ${formatUsd(pool.tvlUsd)} | ${formatPct(pool.apyPct)} |`),
    ...(c.pools.length > topPools.length ? ['', `…and ${c.pools.length - topPools.length} more pools.`] : []),
    '',
    'Links:',
    `- DefiLlama: https://defillama.com/protocol/${slug}`,
    `- DefiLlama yields: https://defillama.com/yields?project=${slug}`,
    ...(site ? [`- Website: ${site}`] : []),
    '',
    'Risk notes (from DefiLlama, unverified):',
    `- Category: ${clean(p?.category) || 'unknown'}`,
    `- Audits: ${clean(p?.audits) || 'unknown'}${audits.length ? ` (${audits.join(', ')})` : ''}`,
    `- Listed on DefiLlama: ${p?.listedAt ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : 'unknown'}`,
    ...(p?.parentProtocol ? [`- Parent: ${clean(p.parentProtocol)}`] : []),
    ...(p?.forkedFrom?.length ? [`- Forked from: ${p.forkedFrom.map(f => clean(f)).join(', ')}`] : []),
    '',
    ...(opts.runUrl ? [`Weekly run: ${opts.runUrl}`, ''] : []),
    `Dedupe key: \`${c.key}\``,
    '',
    '### Affected files / adapters', '',
    `New adapter (none yet). When it exists, map \`${c.slug}\` in src/discovery/config.ts (coveredDefillamaProjects).`, '',
    '### Suggested fix', '',
    'Approve with `agent:fix` to get an ADR in docs/decisions/ as a PR: data source, contracts, risks,',
    'adapter plan. The adapter itself is a separate issue/PR, after the ADR is merged.', '',
    '### How to verify', '',
    'ADR PR: one new file in docs/decisions/, nothing else. Later adapter PR: `yarn test:adapters` passes for it.', '',
    '### Source', '', 'protocol-discovery (weekly)', '',
    '### Fingerprint', '', `protocol-discovery:${c.key}`,
  ]
  return lines.join('\n')
}

export function buildReport(pools: LlamaPool[], protocols: Map<string, LlamaProtocol>, opts: DiscoveryOptions & { maxIssuesPerRun: number; runUrl?: string; now: Date }): DiscoveryReport {
  const { candidates, covered, poolsKept } = discover(pools, protocols, opts)
  const date = opts.now.toISOString().slice(0, 10)
  return {
    generatedAt: opts.now.toISOString(),
    minPoolTvlUsd: opts.minPoolTvlUsd,
    maxIssuesPerRun: opts.maxIssuesPerRun,
    poolsTotal: pools.length,
    poolsKept,
    candidates: candidates.map(c => ({ ...c, title: candidateTitle(c), body: candidateBody(c, { minPoolTvlUsd: opts.minPoolTvlUsd, runUrl: opts.runUrl, date }) })),
    covered,
    protocolsLoaded: protocols.size > 0,
  }
}
