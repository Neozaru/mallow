import { arbitrum, avalanche, base, berachain, bsc, celo, fraxtal, gnosis, linea, mainnet, mantle, metis, monad, optimism, plasma, polygon, rootstock, scroll, sei, sonic, unichain, zksync } from 'viem/chains'
import type { AdapterId } from '@/adapters/types'

/**
 * Weekly protocol discovery (`yarn discover:protocols`, .github/workflows/protocol-discovery.yml).
 * The script prepares a shortlist of stablecoin yield protocols on DefiLlama that no adapter covers and
 * nobody proposed yet; Claude picks the low-risk ones. Proposes only: it never implements anything.
 * See docs/agent/workflow.md#weekly-protocol-discovery.
 */
export const discoveryConfig = {
  poolsUrl: 'https://yields.llama.fi/pools',
  /** Names, links and audit info for the issue body. Optional: discovery still runs if it fails. */
  protocolsUrl: 'https://api.llama.fi/protocols',
  /**
   * A pool counts only if it is a single-asset (`exposure: "single"`) stablecoin pool on a mallow chain
   * with at least this TVL (USD). Also the removal threshold for covered protocols.
   */
  minPoolTvlUsd: 10_000_000,
  /** Candidates Claude studies, highest TVL first, after dropping the ones already proposed. */
  shortlistSize: 12,
  /** Candidate issues Claude may open per run (0 to this). Checked again by the workflow. */
  maxPicks: 3,
}

/**
 * DefiLlama yields project slugs (`project` field of /pools) each adapter covers. Their pools are not
 * candidates. Typed by AdapterId: adding an adapter without a line here fails the type check.
 * An empty list means "not listed separately on DefiLlama": no removal check for that adapter.
 */
export const coveredDefillamaProjects: Record<AdapterId, string[]> = {
  'beefy': ['beefy'],
  'sky-ssr': ['sky-lending'], // sUSDS
  'sdai-gnosis': ['sdai'], // sDAI on Gnosis
  'morpho': ['morpho-blue'], // MetaMorpho vaults
  'aave-v3': ['aave-v3'],
  'aave-umbrella': [], // Umbrella pools are listed under aave-v3 (poolMeta), already covered above
  'pendle-pt': ['pendle-v2'],
  'spark-savings': ['spark-savings'],
  'sparklend': ['sparklend'],
  'fluid-lending': ['fluid-lending'],
  'metamask-money': [], // one vault of DefiLlama's `veda` project, which this doesn't cover as a whole
  'aave-app': [], // Aave App Stable Vault: positions only, no opportunity rows
  'spiko': ['spiko'], // USTBL only: the euro funds are not covered (docs/protocols/spiko.md)
  'superstate': ['invesco-ustb'], // Superstate's other funds are not covered
  'etherfi-liquid': [], // two of ether.fi's Liquid vaults: a DefiLlama project with all of them isn't covered
  // Hides the other Kamino and Jupiter markets and vaults on DefiLlama too.
  'jupiter-lend': ['jupiter-lend'],
  'kamino-lend': ['kamino-lend'],
}

/**
 * DefiLlama `chain` names for every chain of mallowConfig.enabledChains, and Solana (a unit test checks that none
 * is missing). Pools on other chains are ignored.
 */
export const defillamaChainNames: Record<number | 'solana', string[]> = {
  solana: ['Solana'],
  [mainnet.id]: ['Ethereum'],
  [optimism.id]: ['OP Mainnet', 'Optimism'],
  [arbitrum.id]: ['Arbitrum'],
  [scroll.id]: ['Scroll'],
  [base.id]: ['Base'],
  [zksync.id]: ['ZKsync Era', 'zkSync Era'],
  [gnosis.id]: ['Gnosis', 'xDai'],
  [polygon.id]: ['Polygon'],
  [avalanche.id]: ['Avalanche'],
  [linea.id]: ['Linea'],
  [bsc.id]: ['BSC'],
  [sonic.id]: ['Sonic'],
  [fraxtal.id]: ['Fraxtal'],
  [mantle.id]: ['Mantle'],
  [berachain.id]: ['Berachain'],
  [metis.id]: ['Metis'],
  [rootstock.id]: ['Rootstock', 'RSK'],
  [sei.id]: ['Sei'],
  [celo.id]: ['Celo'],
  [unichain.id]: ['Unichain'],
  [plasma.id]: ['Plasma'],
  [monad.id]: ['Monad'],
}
