import { arbitrum, avalanche, base, berachain, bsc, fraxtal, gnosis, linea, mainnet, mantle, metis, optimism, polygon, scroll, sonic, unichain, zksync } from 'viem/chains'

/**
 * Tried in turn after viem's default public RPC, only for chains without a dedicated RPC (no ALCHEMY_API_KEY: CI on
 * agent and Dependabot PRs, local runs). Source, one file per chain id:
 * https://github.com/ethereum-lists/chains/tree/master/_data/chains
 */
export const backupPublicRpcs: Record<number, string[]> = {
  [mainnet.id]: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'],
  [optimism.id]: ['https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org'],
  [arbitrum.id]: ['https://arbitrum-one-rpc.publicnode.com'],
  [scroll.id]: ['https://scroll-rpc.publicnode.com'],
  [base.id]: ['https://base-rpc.publicnode.com'],
  [zksync.id]: ['https://zksync.drpc.org'],
  [gnosis.id]: ['https://gnosis-rpc.publicnode.com'],
  [polygon.id]: ['https://polygon-bor-rpc.publicnode.com'],
  [avalanche.id]: ['https://avalanche-c-chain-rpc.publicnode.com'],
  [linea.id]: ['https://linea-rpc.publicnode.com'],
  [bsc.id]: ['https://bsc-rpc.publicnode.com'],
  [sonic.id]: ['https://sonic-rpc.publicnode.com', 'https://sonic.drpc.org'],
  [fraxtal.id]: ['https://fraxtal-rpc.publicnode.com'],
  [mantle.id]: ['https://mantle-rpc.publicnode.com'],
  [berachain.id]: ['https://berachain-rpc.publicnode.com'],
  [metis.id]: ['https://metis-rpc.publicnode.com', 'https://metis.drpc.org'],
  [unichain.id]: ['https://unichain-rpc.publicnode.com'],
}
