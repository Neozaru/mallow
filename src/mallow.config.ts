import type { Address } from 'viem'
import { arbitrum, base, gnosis, mainnet, optimism, scroll, zksync, polygon, avalanche, linea, sonic, bsc, fraxtal, mantle, berachain, metis, rootstock, sei, celo, unichain, plasma, monad } from 'viem/chains'
import type { Chain } from 'viem/chains'

/**
 * No secret here (this file is bundled in the browser). RPC URLs are built server-side only,
 * from `alchemySubdomain` + the ALCHEMY_API_KEY env var (see src/lib/server/rpc.ts).
 */
type ChainConfig = {
  /** https://<alchemySubdomain>.g.alchemy.com/v2/<ALCHEMY_API_KEY> */
  alchemySubdomain?: string
  /** Full URL override, used instead of Alchemy. Must not contain a secret. */
  rpcUrl?: string
}

const enabledChains = [
  mainnet,
  optimism, 
  arbitrum, 
  scroll,
  base, 
  zksync, 
  gnosis,
  polygon, 
  avalanche, 
  linea,
  bsc,
  sonic,
  fraxtal,
  mantle,
  berachain,
  metis,
  rootstock,
  sei,
  celo,
  unichain,
  plasma,
  monad
] as [Chain, ...Chain[]]

type ChainId = (typeof enabledChains[number])['id']

type RiskAlgo = 'avg' | 'max' | 'weighted'

type MallowConfig = {
  enabledChains: readonly [Chain, ...Chain[]];
  chains: { [c in ChainId]: ChainConfig };
  mallowContractAddresses: { [c in ChainId]: { manager: Address, bridgeHandler: Address } };
  risks: {
    algo: RiskAlgo;
    defaults: {
      chains: number;
      protocols: number;
      symbols: number;
    };
    chains: { [chainId: number]: RiskValue };
    protocols: { [protocol: string]: RiskValue };
    symbols: { [symbol: string]: RiskValue };
  }
}

const mallowConfig: MallowConfig = {
  enabledChains,
  chains: {
    [mainnet.id]: { alchemySubdomain: 'eth-mainnet' },
    [optimism.id]: { alchemySubdomain: 'opt-mainnet' },
    [arbitrum.id]: { alchemySubdomain: 'arb-mainnet' },
    [scroll.id]: { alchemySubdomain: 'scroll-mainnet' },
    [zksync.id]: { alchemySubdomain: 'zksync-mainnet' },
    [gnosis.id]: { alchemySubdomain: 'gnosis-mainnet' },
    [base.id]: { alchemySubdomain: 'base-mainnet' },
    [polygon.id]: { alchemySubdomain: 'polygon-mainnet' },
    [sonic.id]: { alchemySubdomain: 'sonic-mainnet' },
    [avalanche.id]: { alchemySubdomain: 'avax-mainnet' },
    [bsc.id]: { alchemySubdomain: 'bnb-mainnet' },
    [linea.id]: { alchemySubdomain: 'linea-mainnet' },
    [fraxtal.id]: { alchemySubdomain: 'frax-mainnet' },
    [mantle.id]: { alchemySubdomain: 'mantle-mainnet' },
    [berachain.id]: { alchemySubdomain: 'berachain-mainnet' },
    [metis.id]: { alchemySubdomain: 'metis-mainnet' },
    [rootstock.id]: { alchemySubdomain: 'rootstock-mainnet' },
    [sei.id]: { alchemySubdomain: 'sei-mainnet' },
    [celo.id]: { alchemySubdomain: 'celo-mainnet' },
    [unichain.id]: { alchemySubdomain: 'unichain-mainnet' },
    [plasma.id]: { alchemySubdomain: 'plasma-mainnet' },
    // Public RPC that keeps past state: the metamask-money APY reads a week back (docs/protocols/metamask-money.md).
    [monad.id]: { rpcUrl: 'https://rpc2.monad.xyz' },
  },
  mallowContractAddresses: {
    [base.id]: {
      // manager: '0x4E00a24d7A6CF315EBc631A612E56a4037B0EE57'
      // manager: '0xD89F7f0cB4B122123755A3EF0d43c7015A747FB6' // With spot
      // manager: '0x71E9Bf1e3cdfEB5f72E15164d1c59B571F279a85' all ERC
      manager: '0x4C3a38e4bd4F071C0D8B952B81fd19A1Ff57b5bf',
      bridgeHandler: '0x7052E4379026a4C98207A78F1d57B1D69dCB1a4e'
    },
    [arbitrum.id]: {
      manager: '0x053a5478A7e6627939B366189361bBEfA9Cc94d1',
      bridgeHandler: '0x3DdDC12bc69a0fA74507F2F1c95176938446F7fA'
    }
  },
  risks: {
    algo: 'max',
    defaults: {
      chains: 2,
      protocols: 3,
      symbols: 3
    },
    chains: {
      [mainnet.id]: 0,
      [optimism.id]: 1,
      [base.id]: 1,
      [arbitrum.id]: 1,
      [scroll.id]: 2,
      [zksync.id]: 2,
      [gnosis.id]: 1,
      [polygon.id]: 2,
      [sonic.id]: 2,
      [avalanche.id]: 2,
      [linea.id]: 2,
      [bsc.id]: 1,
      [mantle.id]: 2,
      [fraxtal.id]: 1,
      [monad.id]: 2
    },
    protocols: {
      spot: 0,
      aave: 0,
      morpho: 1,
      beefy: 2,
      dsr: 1,
      ssr: 1,
      pendle: 2,
      spark: 2,
      fluid: 2,
      metamask: 2
    },
    symbols: {
      EURE: 1,
      AUSDC: 1,
      AUSDT: 1,
      ADAI: 1,
      AUSDS: 2,
      USDC: 0,
      JPYC: 2,
      EURC: 0,
      USDT: 1,
      USDT0: 1,
      'USD₮0': 1,
      DAI: 1,
      SDAI: 1,
      XDAI: 1,
      WXDAI: 1,
      USDS: 1,
      GHO: 1,
      STKGHO: 2,
      STKAGHO: 2,
      STKAUSDC: 2,
      STKAUSDT: 2,
      STKAUSDT0: 2,
      PTAUSDT0: 2,
      MUSD: 2,
    }
  }
}

export default mallowConfig
