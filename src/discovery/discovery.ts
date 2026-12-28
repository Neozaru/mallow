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
  /** "single" (one asset deposited) or "multi" (LP). */
  exposure: string | null;
}

/** One row of DefiLlama /protocols (enrichment only, every field optional). */
export type LlamaProtocol = {
  slug?: string;
  name?: string;
  url?: string;
  description?: string;
  category?: string;
  audits?: string;
  audit_links?: string[] | null;
  listedAt?: number | null;
  parentProtocol?: string | null;
  forkedFrom?: string[] | null;
  tvl?: number | null;
}

/**
 * An issue or PR of the repo, reduced to the keys found in its body (`protocol-candidate:<slug>`,
 * `protocol-gone:<adapter>`). Written by the workflow before the script runs.
 */
export type ExistingItem = {
  number: number;
  kind: 'issue' | 'pr';
  state: 'open' | 'closed';
  /** Issues: completed / not_planned / duplicate. PRs: merged / unmerged. */
  reason: string | null;
  keys: string[];
}

export type DiscoveryOptions = {
  minPoolTvlUsd: number;
  shortlistSize: number;
  /** DefiLlama chain name → chain id, for the chains mallow shows only. */
  chainIdByName: Map<string, ChainIdAny>;
  covered: Record<AdapterId, string[]>;
  /** null: GitHub state unknown (local run), nothing is dropped as already proposed. */
  existing: ExistingItem[] | null;
}

export type CandidatePool = { id: string; chain: string; symbol: string; tvlUsd: number; apyPct: number | null }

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
  pools: CandidatePool[];
  /** Risk inputs from DefiLlama /protocols, cleaned. Unverified. */
  info: {
    category: string | null;
    audits: string | null;
    auditLinks: string[];
    listedOn: string | null;
    parent: string | null;
    forkedFrom: string[];
    protocolTvlUsd: number | null;
    website: string | null;
    description: string | null;
  };
}

export type ShortlistEntry = Candidate & {
  /** Candidate issue title. */
  title: string;
  /** Candidate issue body. `{{ASSESSMENT}}` is replaced by Claude's reasoning. */
  body: string;
  /** Short markdown block for the "none low-risk" proposal issue (data + key, no reasoning). */
  summary: string;
}

export type CoveredStatus = {
  adapter: AdapterId;
  slugs: string[];
  /** Stablecoin single-asset TVL on enabled chains, pools at or above the threshold. */
  tvlUsd: number;
  poolCount: number;
  status: 'ok' | 'below_threshold' | 'gone' | 'not_tracked';
  /** Only for `gone`: the issue to open (the workflow dedupes on `key`). */
  issue?: { key: string; title: string; body: string };
}

export type DiscoveryReport = {
  generatedAt: string;
  minPoolTvlUsd: number;
  poolsTotal: number;
  poolsKept: number;
  /** false: no GitHub state given, so nothing was dropped as already proposed. */
  deduped: boolean;
  protocolsLoaded: boolean;
  /** For Claude: the highest-TVL candidates not proposed yet. */
  shortlist: ShortlistEntry[];
  /** Candidates left out of the shortlist, with why (already proposed, below the shortlist size…). */
  skipped: { slug: string; tvlUsd: number; reason: string }[];
  covered: CoveredStatus[];
}

export const ASSESSMENT_PLACEHOLDER = '{{ASSESSMENT}}'
const POOL_ID = /^[A-Za-z0-9-]{1,80}$/
/** Slugs that can't round-trip through the key regex the workflow uses are never proposed. */
export const SLUG = /^[A-Za-z0-9._-]{1,80}$/

export function candidateKey(slug: string): string {
  return `protocol-candidate:${slug}`
}

export function goneKey(adapter: string): string {
  return `protocol-gone:${adapter}`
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
      (row.apy === null || row.apy === undefined || typeof row.apy === 'number') &&
      (row.exposure === null || row.exposure === undefined || typeof row.exposure === 'string')
    if (!ok) { invalid++; continue }
    pools.push({
      pool: row.pool as string,
      chain: row.chain as string,
      project: row.project as string,
      symbol: row.symbol as string,
      tvlUsd: row.tvlUsd as number,
      apy: Number.isFinite(row.apy) ? row.apy as number : null,
      stablecoin: row.stablecoin as boolean,
      exposure: typeof row.exposure === 'string' ? row.exposure : null,
    })
  }
  // A few odd rows are normal; many means the schema moved.
  assertShape(invalid <= Math.max(10, data.length * 0.01), `DefiLlama pools: ${invalid}/${data.length} rows without pool/chain/project/symbol/tvlUsd/stablecoin`, source)
  assertShape(pools.some(p => p.exposure !== null), 'DefiLlama pools: no row has `exposure`', source)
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

/** Where a key already appears, as a short reason (`open issue #12`), or null. First match wins. */
export function findExisting(existing: ExistingItem[], key: string): { item: ExistingItem; reason: string } | null {
  const hits = existing.filter(e => e.keys.includes(key))
  const pick = hits.find(e => e.state === 'open') ?? hits[0]
  if (!pick) return null
  const what = pick.kind === 'pr' ? 'PR' : 'issue'
  const reason = pick.state === 'open' ? `open ${what} #${pick.number}` : `closed ${what} #${pick.number} (${pick.reason ?? 'closed'})`
  return { item: pick, reason }
}

function protocolInfo(p: LlamaProtocol | undefined): Candidate['info'] {
  return {
    category: clean(p?.category) || null,
    audits: clean(p?.audits) || null,
    auditLinks: (p?.audit_links ?? []).map(safeUrl).filter((u): u is string => !!u).slice(0, 5),
    listedOn: typeof p?.listedAt === 'number' ? new Date(p.listedAt * 1000).toISOString().slice(0, 10) : null,
    parent: clean(p?.parentProtocol) || null,
    forkedFrom: (p?.forkedFrom ?? []).map(f => clean(f)).filter(Boolean),
    protocolTvlUsd: typeof p?.tvl === 'number' && Number.isFinite(p.tvl) ? p.tvl : null,
    website: safeUrl(p?.url),
    description: clean(p?.description, 300) || null,
  }
}

export function discover(pools: LlamaPool[], protocols: Map<string, LlamaProtocol>, opts: Pick<DiscoveryOptions, 'minPoolTvlUsd' | 'chainIdByName' | 'covered'>) {
  const coveredSlugs = new Set(Object.values(opts.covered).flat())
  const kept = pools.filter(p => p.stablecoin && p.exposure === 'single' && opts.chainIdByName.has(p.chain) && p.tvlUsd >= opts.minPoolTvlUsd)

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
      name: clean(protocol?.name) || clean(slug),
      key: candidateKey(slug),
      tvlUsd: list.reduce((s, p) => s + p.tvlUsd, 0),
      apyMinPct: apys.length ? Math.min(...apys) : null,
      apyMaxPct: apys.length ? Math.max(...apys) : null,
      chains: [...new Set(sorted.map(p => clean(p.chain)))],
      assets: [...new Set(sorted.map(p => clean(p.symbol)))],
      poolCount: list.length,
      pools: sorted.map(p => ({ id: p.pool, chain: clean(p.chain), symbol: clean(p.symbol), tvlUsd: p.tvlUsd, apyPct: p.apy })),
      info: protocolInfo(protocol),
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

function links(c: Candidate): string[] {
  const slug = encodeURIComponent(c.slug)
  return [
    `- DefiLlama: https://defillama.com/protocol/${slug}`,
    `- DefiLlama yields: https://defillama.com/yields?project=${slug}`,
    ...(c.info.website ? [`- Website: ${c.info.website}`] : []),
  ]
}

function riskNotes(c: Candidate): string[] {
  const i = c.info
  return [
    `- Category: ${i.category ?? 'unknown'}`,
    `- Audits: ${i.audits ?? 'unknown'}${i.auditLinks.length ? ` (${i.auditLinks.join(', ')})` : ''}`,
    `- Listed on DefiLlama: ${i.listedOn ?? 'unknown'}`,
    ...(i.protocolTvlUsd !== null ? [`- Protocol TVL (all chains, all pools): ${formatUsd(i.protocolTvlUsd)}`] : []),
    ...(i.parent ? [`- Parent: ${i.parent}`] : []),
    ...(i.forkedFrom.length ? [`- Forked from: ${i.forkedFrom.join(', ')}`] : []),
  ]
}

function evidence(c: Candidate, minPoolTvlUsd: number, date: string): string[] {
  return [
    '```text',
    `DefiLlama yields, ${date}: single-asset stablecoin pools of "${c.slug}" on mallow chains, each ≥ ${formatUsd(minPoolTvlUsd)} TVL`,
    `TVL (sum):  ${formatUsd(c.tvlUsd)}`,
    `APY range:  ${formatPct(c.apyMinPct)} to ${formatPct(c.apyMaxPct)} (DefiLlama apy, base + reward, percent)`,
    `Pools:      ${c.poolCount}`,
    `Chains:     ${c.chains.join(', ')}`,
    `Assets:     ${c.assets.slice(0, 20).join(', ')}${c.assets.length > 20 ? ', …' : ''}`,
    '```',
  ]
}

export function candidateTitle(c: Candidate): string {
  return `Protocol candidate: ${c.name}`
}

export function candidateBody(c: Candidate, opts: { minPoolTvlUsd: number; runUrl?: string; date: string }): string {
  const topPools = c.pools.slice(0, 10)
  return [
    '### Category', '', 'protocol new', '',
    '### Severity', '', 'medium', '',
    '### Evidence', '',
    ...evidence(c, opts.minPoolTvlUsd, opts.date),
    '',
    '| pool | chain | asset | TVL | APY |',
    '|---|---|---|---|---|',
    ...topPools.map(pool => `| ${POOL_ID.test(pool.id) ? `[${pool.id.slice(0, 8)}](https://defillama.com/yields/pool/${pool.id})` : 'n/a'} | ${pool.chain} | ${pool.symbol} | ${formatUsd(pool.tvlUsd)} | ${formatPct(pool.apyPct)} |`),
    ...(c.pools.length > topPools.length ? ['', `…and ${c.pools.length - topPools.length} more pools.`] : []),
    '',
    'Why this one (Claude, from DefiLlama data only, no web access):',
    '',
    ASSESSMENT_PLACEHOLDER,
    '',
    'Links:', ...links(c), '',
    'Risk notes (from DefiLlama, unverified):', ...riskNotes(c), '',
    ...(opts.runUrl ? [`Weekly run: ${opts.runUrl}`, ''] : []),
    `Dedupe key: \`${c.key}\``,
    '',
    '### Affected files / adapters', '',
    `New adapter (none yet). When it exists, map \`${c.slug}\` in src/discovery/config.ts (coveredDefillamaProjects).`, '',
    '### Suggested fix', '',
    'Approve with `agent:fix` to get ONE PR with the adapter (src/adapters/<id>/, registry, UI hook, discovery',
    'mapping) and a mini decision record docs/protocols/<id>.md (data source, contracts, risks, limits).', '',
    '### How to verify', '',
    '`yarn test:adapters` passes for the new adapter and docs/protocols/<id>.md exists. If it can\'t pass, no PR: the agent comments here.', '',
    '### Source', '', 'protocol-discovery (weekly)', '',
    '### Fingerprint', '', `protocol-discovery:${c.key}`,
  ].join('\n')
}

/** Block for the "no low-risk candidate" proposal issue. The workflow adds Claude's reasoning under it. */
export function candidateSummary(c: Candidate, minPoolTvlUsd: number, date: string): string {
  return [
    `#### ${c.name} (\`${c.slug}\`)`, '',
    ...evidence(c, minPoolTvlUsd, date), '',
    ...links(c), ...riskNotes(c), '',
    `Dedupe key: \`${c.key}\``,
  ].join('\n')
}

export function goneIssue(s: CoveredStatus, opts: { runUrl?: string; date: string }): CoveredStatus['issue'] {
  const key = goneKey(s.adapter)
  return {
    key,
    title: `[protocol removed] ${s.adapter}: gone from DefiLlama`,
    body: [
      '### Category', '', 'protocol removed', '',
      '### Severity', '', 'medium', '',
      '### Evidence', '',
      '```text',
      `DefiLlama yields, ${opts.date}: no pool at all for project ${s.slugs.map(x => `"${x}"`).join(', ')}`,
      `(mapped to adapter ${s.adapter} in src/discovery/config.ts, coveredDefillamaProjects)`,
      '```', '',
      ...(opts.runUrl ? [`Weekly run: ${opts.runUrl}`, ''] : []),
      `Dedupe key: \`${key}\``, '',
      '### Affected files / adapters', '',
      `src/discovery/config.ts`, `adapter: ${s.adapter}`, '',
      '### Suggested fix', '',
      'Unknown. Either DefiLlama renamed the project (update the slug in coveredDefillamaProjects) or the',
      'protocol is winding down (check `yarn test:adapters`, consider delisting the adapter).', '',
      '### How to verify', '',
      `\`yarn discover:protocols\` no longer reports \`${s.adapter}: gone\`.`, '',
      '### Source', '', 'protocol-discovery (weekly)', '',
      '### Fingerprint', '', `protocol-discovery:${key}`,
    ].join('\n'),
  }
}

export function buildReport(pools: LlamaPool[], protocols: Map<string, LlamaProtocol>, opts: DiscoveryOptions & { runUrl?: string; now: Date }): DiscoveryReport {
  const { candidates, covered, poolsKept } = discover(pools, protocols, opts)
  const date = opts.now.toISOString().slice(0, 10)
  const shortlist: ShortlistEntry[] = []
  const skipped: DiscoveryReport['skipped'] = []
  for (const c of candidates) {
    const hit = opts.existing ? findExisting(opts.existing, c.key) : null
    const reason = !SLUG.test(c.slug) ? 'slug with unexpected characters'
      : hit ? `already proposed: ${hit.reason}`
        : shortlist.length >= opts.shortlistSize ? 'beyond the shortlist size'
          : null
    if (reason) { skipped.push({ slug: clean(c.slug), tvlUsd: c.tvlUsd, reason }); continue }
    shortlist.push({
      ...c,
      title: candidateTitle(c),
      body: candidateBody(c, { minPoolTvlUsd: opts.minPoolTvlUsd, runUrl: opts.runUrl, date }),
      summary: candidateSummary(c, opts.minPoolTvlUsd, date),
    })
  }
  return {
    generatedAt: opts.now.toISOString(),
    minPoolTvlUsd: opts.minPoolTvlUsd,
    poolsTotal: pools.length,
    poolsKept,
    deduped: opts.existing !== null,
    protocolsLoaded: protocols.size > 0,
    shortlist,
    skipped,
    covered: covered.map(s => s.status === 'gone' ? { ...s, issue: goneIssue(s, { runUrl: opts.runUrl, date }) } : s),
  }
}
