import { arbitrum, avalanche, base, berachain, bsc, celo, fraxtal, gnosis, linea, mainnet, mantle, metis, optimism, plasma, polygon, rootstock, scroll, sei, sonic, unichain, zksync } from 'viem/chains'
import type { AdapterId } from '@/adapters/types'

/**
 * Weekly protocol discovery (`yarn discover:protocols`, .github/workflows/protocol-discovery.yml).
 * Finds stablecoin yield protocols on DefiLlama that no adapter covers yet. Proposes only: it never
 * implements anything. See docs/agent/workflow.md#weekly-protocol-discovery.
 */
export const discoveryConfig = {
  poolsUrl: 'https://yields.llama.fi/pools',
  /** Names, links and audit info for the issue body. Optional: discovery still runs if it fails. */
  protocolsUrl: 'https://api.llama.fi/protocols',
  /** A pool counts only at or above this TVL (USD). Also the removal threshold for covered protocols. */
  minPoolTvlUsd: 10_000_000,
  /** New issues per run, highest TVL first. Everything else goes to the job summary. */
  maxIssuesPerRun: 3,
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
}

/**
 * DefiLlama `chain` names for every chain of mallowConfig.enabledChains (a unit test checks that none
 * is missing). Pools on other chains are ignored.
 */
export const defillamaChainNames: Record<number, string[]> = {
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
}
