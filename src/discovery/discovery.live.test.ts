/**
 * `yarn discover:protocols`: weekly protocol discovery (no Claude call, no GitHub call, no secret).
 * Reads DefiLlama yields, writes discovery-report.json: candidates (highest TVL first, with the issue
 * title and body ready) and the status of the protocols adapters already cover. Opening issues, dedupe
 * and the cap are done by .github/workflows/protocol-discovery.yml. Fails only if the pools source fails.
 */
import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fetchJson } from '@/adapters/fetchJson'
import mallowConfig from '@/mallow.config'
import { coveredDefillamaProjects, defillamaChainNames, discoveryConfig } from './config'
import { buildReport, formatUsd, indexProtocols, parsePools } from './discovery'

const DISCOVERY_REPORT_PATH = 'discovery-report.json'

describe('protocol discovery (DefiLlama, live)', () => {
  it('writes discovery-report.json', async () => {
    const pools = parsePools(await fetchJson<unknown>(discoveryConfig.poolsUrl), discoveryConfig.poolsUrl)
    let protocols = new Map()
    try {
      protocols = indexProtocols(await fetchJson<unknown>(discoveryConfig.protocolsUrl))
    } catch (error) {
      console.warn(`DefiLlama protocols unavailable, issues will use slugs: ${(error as Error).message}`)
    }
    const chainIdByName = new Map<string, number>()
    for (const chain of mallowConfig.enabledChains) {
      for (const name of defillamaChainNames[chain.id] ?? []) chainIdByName.set(name, chain.id)
    }
    const report = buildReport(pools, protocols, {
      minPoolTvlUsd: discoveryConfig.minPoolTvlUsd,
      maxIssuesPerRun: discoveryConfig.maxIssuesPerRun,
      chainIdByName,
      covered: coveredDefillamaProjects,
      runUrl: process.env.RUN_URL || undefined,
      now: new Date(),
    })
    writeFileSync(DISCOVERY_REPORT_PATH, JSON.stringify(report, null, 2))

    console.log([
      '',
      `Protocol discovery: ${report.poolsKept}/${report.poolsTotal} pools kept (stablecoin, mallow chains, ≥ ${formatUsd(report.minPoolTvlUsd)})`,
      ...report.candidates.map(c => `  + ${c.slug.padEnd(28)} ${formatUsd(c.tvlUsd).padStart(9)}  ${c.poolCount} pools  ${c.chains.join(', ')}`),
      ...report.covered.filter(c => c.status !== 'ok').map(c => `  ! ${c.adapter}: ${c.status} (${c.slugs.join(', ') || 'no slug'})`),
      `Full report: ${DISCOVERY_REPORT_PATH}`,
      '',
    ].join('\n'))
    expect(report.poolsTotal).toBeGreaterThan(0)
  })
})
