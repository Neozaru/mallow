/**
 * `yarn discover:protocols`: data step of the weekly protocol discovery (no Claude call, no GitHub call,
 * no secret). Reads DefiLlama yields and writes:
 *   - discovery-report.json: everything (shortlist with issue texts, skipped candidates, covered status);
 *   - discovery-shortlist.json: the shortlist only, without issue texts, for Claude to study.
 * DISCOVERY_EXISTING=<file> (JSON array of ExistingItem, written by the workflow from the repo's issues and
 * PRs) drops candidates already proposed. Unset (local run): nothing is dropped.
 * Fails only if the pools source fails. See .github/workflows/protocol-discovery.yml.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { omit } from 'lodash'
import { describe, expect, it } from 'vitest'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import { coveredDefillamaProjects, defillamaChainNames, discoveryConfig } from './config'
import { buildReport, formatUsd, indexProtocols, parsePools, type ExistingItem, type LlamaProtocol } from './discovery'

const REPORT_PATH = 'discovery-report.json'
const SHORTLIST_PATH = 'discovery-shortlist.json'

describe('protocol discovery (DefiLlama, live)', () => {
  it('writes discovery-report.json and discovery-shortlist.json', async () => {
    const pools = parsePools(await fetchJson<unknown>(discoveryConfig.poolsUrl), discoveryConfig.poolsUrl)
    let protocols = new Map<string, LlamaProtocol>()
    try {
      protocols = indexProtocols(await fetchJson<unknown>(discoveryConfig.protocolsUrl))
    } catch (error) {
      console.warn(`DefiLlama protocols unavailable, no names or risk notes: ${(error as Error).message}`)
    }
    const existingFile = process.env.DISCOVERY_EXISTING
    const existing = existingFile ? JSON.parse(readFileSync(existingFile, 'utf8')) as ExistingItem[] : null
    if (!existing) console.warn('DISCOVERY_EXISTING not set: candidates already proposed are not dropped.')

    const chainIdByName = new Map<string, ChainIdAny>()
    for (const chainId of [...mallowConfig.enabledChains.map(c => c.id), 'solana' as const]) {
      for (const name of defillamaChainNames[chainId] ?? []) chainIdByName.set(name, chainId)
    }
    const report = buildReport(pools, protocols, {
      minPoolTvlUsd: discoveryConfig.minPoolTvlUsd,
      shortlistSize: discoveryConfig.shortlistSize,
      chainIdByName,
      covered: coveredDefillamaProjects,
      existing,
      runUrl: process.env.RUN_URL || undefined,
      now: new Date(),
    })
    writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2))
    writeFileSync(SHORTLIST_PATH, JSON.stringify({
      generatedAt: report.generatedAt,
      minPoolTvlUsd: report.minPoolTvlUsd,
      maxPicks: discoveryConfig.maxPicks,
      candidates: report.shortlist.map(c => ({ ...omit(c, ['body', 'summary', 'title']), pools: c.pools.slice(0, 10) })),
    }, null, 2))

    console.log([
      '',
      `Protocol discovery: ${report.poolsKept}/${report.poolsTotal} pools kept (single-asset stablecoin, mallow chains, ≥ ${formatUsd(report.minPoolTvlUsd)})`,
      'Shortlist:',
      ...report.shortlist.map(c => `  + ${c.slug.padEnd(28)} ${formatUsd(c.tvlUsd).padStart(9)}  ${c.poolCount} pools  ${c.chains.join(', ')}`),
      ...report.skipped.filter(s => s.reason.startsWith('already') || s.reason.startsWith('slug')).map(s => `  - ${s.slug}: ${s.reason}`),
      ...report.covered.filter(c => c.status !== 'ok').map(c => `  ! ${c.adapter}: ${c.status} (${c.slugs.join(', ') || 'no slug'})`),
      `Files: ${REPORT_PATH}, ${SHORTLIST_PATH}`,
      '',
    ].join('\n'))
    expect(report.poolsTotal).toBeGreaterThan(0)
  })
})
