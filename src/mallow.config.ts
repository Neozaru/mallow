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

type MallowConfig = {
  enabledChains: readonly [Chain, ...Chain[]];
  chains: { [c in ChainId]: ChainConfig };
  mallowContractAddresses: { [c in ChainId]: { manager: Address, bridgeHandler: Address } };
  /**
   * Tokenized stocks (ADR 0017): each issuer's public API. Its list is what makes a token a stock, never a name or a
   * symbol (anyone can create a fake "AAPLx").
   */
  stockIssuers: {
    xstocks: { apiUrl: string; logoHost: string };
    /** Its tokens are on one EVM chain (ADR 0019). */
    coinbase: { apiUrl: string; logoHost: string; chainId: ChainId };
  };
  /** 0 to 3 (S, L, M, H). Formula, rubric, reasons and sources: docs/decisions/0010-risk-measurement.md */
  risks: {
    /** Unlisted chain: 2. */
    chains: { [chainId: number]: RiskValue; solana: RiskValue };
    /** Floor for one platform on one chain, keyed `platform.chainId`. */
    markets: { [platformOnChain: string]: RiskValue };
    /** A token's own value: no position may be below it (unit test). Not part of the formula. */
    tokens: { [token: string]: RiskValue };
    /** Keyed `platform.TOKEN` (uppercase, without `.e`). Unlisted: 3. */
    positions: { [platformToken: string]: RiskValue };
    /** Keyed by opportunity id, replaces the position value. */
    vaults: { [id: string]: RiskValue };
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
  stockIssuers: {
    xstocks: {
      // https://docs.xstocks.fi/apis/openapi (public, no key)
      apiUrl: 'https://api.xstocks.fi/api/v2/public',
      // The only host a logo is accepted from, the one of each asset's `logo`: https://api.xstocks.fi/api/v2/public/assets
      logoHost: 'xstocks-metadata.backed.fi',
    },
    coinbase: {
      // https://docs.base.org/sdks/tokenized-stocks/overview (public, no key)
      apiUrl: 'https://api.coinbase.com/v1',
      // The only host a logo is accepted from, the one of each token's `icon_url`: https://api.coinbase.com/v1/tokenized-stocks
      logoHost: 'api.coinbase.com',
      chainId: base.id,
    },
  },
  risks: {
    chains: {
      [mainnet.id]: 0,
      [optimism.id]: 1,
      [base.id]: 1,
      [arbitrum.id]: 1,
      [unichain.id]: 1,
      [scroll.id]: 2,
      [zksync.id]: 2,
      [gnosis.id]: 2,
      [polygon.id]: 2,
      [sonic.id]: 2,
      [avalanche.id]: 2,
      [linea.id]: 2,
      [bsc.id]: 2,
      [mantle.id]: 2,
      [fraxtal.id]: 2,
      [monad.id]: 2,
      solana: 2
    },
    markets: {
      [`aave.${plasma.id}`]: 3,
    },
    tokens: {
      USDC: 0,
      EURC: 0,
      USDT: 1,
      USDT0: 1,
      'USD₮0': 1,
      DAI: 1,
      SDAI: 1,
      WXDAI: 1,
      USDS: 1,
      GHO: 1,
      EURE: 1,
      MUSD: 2,
      JPYC: 2,
    },
    positions: {
      'aave.USDC': 0,
      'aave.EURC': 0,
      'aave.USDT': 1,
      'aave.USDT0': 1,
      'aave.USD₮0': 1,
      'aave.DAI': 1,
      'aave.WXDAI': 1,
      'aave.USDS': 1,
      'aave.SDAI': 1,
      'aave.GHO': 1,
      'aave.EURE': 1,
      'aave.MUSD': 2,
      'aave.STKAUSDC': 2,
      'aave.STKAUSDT': 2,
      'aave.STKAGHO': 2,

      'morpho.USDC': 1,
      'morpho.EURC': 1,
      'morpho.DAI': 1,
      'morpho.USDT': 1,
      'morpho.USDT0': 1,

      // SparkLend and Spark Savings share the platform: the higher value here, SparkLend lowered in `vaults`.
      'spark.USDC': 2,
      'spark.USDT': 2,
      'spark.DAI': 1,
      'spark.USDS': 1,

      'ssr.USDS': 1,
      'dsr.SDAI': 1,

      'fluid.USDC': 3,
      'fluid.USDT': 3,
      'fluid.USD₮0': 3,
      'fluid.USDT0': 3,
      'fluid.GHO': 3,

      'pendle.PTAUSDC': 2,
      'pendle.PTAUSDT': 2,
      'pendle.PTAGHO': 2,
      'pendle.PTSDAI': 2,
      'pendle.PTUSDS': 2,
      'pendle.PTSTKAUSDC': 2,
      'pendle.PTSTKAUSDT': 2,
      'pendle.PTSTKGHO': 2,
      'pendle.PTAUSDT0': 3,

      'metamask.MUSD': 2,

      // Money market fund of US T-bills (docs/protocols/spiko.md).
      'spiko.USTBL': 1,

      // Fund of US T-bills (docs/protocols/superstate.md).
      'superstate.USTB': 1,

      // Liquid USD and Liquid EUR: private credit and strategy dollars (docs/protocols/etherfi-liquid.md).
      'etherfi.USDC': 3,
      'etherfi.EURC': 3,

      // Kamino Lend main market (docs/protocols/kamino-lend.md). PYUSD and USDG: nobody reviewed the token, so H.
      'kamino.USDC': 2,
      'kamino.USDT': 2,
      'kamino.USDS': 2,

      // Jupiter Lend: H until its collateral is reviewed (docs/protocols/jupiter-lend.md).
      'jupiter.USDC': 3,
      'jupiter.USDT': 3,
      'jupiter.USDS': 3,
      'jupiter.EURC': 3,

      // Beefy: H unless the vault is reviewed (`vaults`).
      'beefy.USDC': 3,
      'beefy.USDT': 3,
      'beefy.USD₮0': 3,
      'beefy.EURC': 3,
      'beefy.USDS': 3,
    },
    vaults: {
      'sparklend-usdc-1': 1,
      'sparklend-usdt-1': 1,

      // Beefy vaults with reviewed collateral.
      'morpho-v2-ethereum-steakhouse-prime-usdc': 2,
      'morpho-v2-ethereum-steakhouse-prime-usdt': 2,
      'morpho-steakhouse-usdc': 2,
      'morpho-v2-ethereum-steakhouse-high-yield-usdt': 2,
      'morpho-eth-gauntlet-prime-usdc': 2,
      'morpho-eth-kpk-usdc': 2,
      'morpho-base-gauntlet-prime-usdc': 2,
      'morpho-base-gauntlet-frontier-usdc': 2,
      'morpho-base-steakhouse-prime-eurc': 2,
      'morpho-arb-steakhouse-usdc': 2,
      'morpho-arb-steakhouse-v2-usdc': 2,
      'morpho-arb-steakhouse-usdt': 2,
      'morpho-arb-gauntlet-core-usdc': 2,
      'morpho-arb-gauntlet-prime-usdc': 2,
      'morpho-arb-hyperithm-usdc': 2,
      'morpho-op-gauntlet-prime-usdc': 2,
      'sky-usds-spk': 2,
      'aavev4-avax-usdc': 2,
      'aavev4-avax-usdt': 2,
    }
  }
}

export default mallowConfig
