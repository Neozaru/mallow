import mallowConfig from '@/mallow.config'

// docs/decisions/0010-risk-measurement.md
const UNLISTED_CHAIN_RISK: RiskValue = 2
const UNREVIEWED_RISK: RiskValue = 3

type Params = { id: string; platform: string; symbol: string; chainId: ChainIdAny }

/** Worst of the chain, the market (platform on that chain) and the position (vault id, else platform.TOKEN). */
const getOpportunityRisk = ({ id, platform, symbol, chainId }: Params): RiskValue => {
  const { chains, markets, positions, vaults } = mallowConfig.risks
  const token = symbol.split('.')[0].toUpperCase() // bridged variants: DAI.e, USDC.e
  return Math.max(
    chains[chainId] ?? UNLISTED_CHAIN_RISK,
    markets[`${platform}.${chainId}`] ?? 0,
    vaults[id] ?? positions[`${platform}.${token}`] ?? UNREVIEWED_RISK,
  ) as RiskValue
}

export default getOpportunityRisk
