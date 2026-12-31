import { formatUnits, parseAbi, type Address } from 'viem'
import { mainnet, optimism } from 'viem/chains'
import { assertShape, toAdapterError } from '../errors'
import type { AdapterContext, AdapterResult, Opportunity, ProtocolAdapter } from '../types'
import { readVedaSharePrice } from '../veda'

// Addresses and sources: docs/protocols/etherfi-liquid.md

/** Liquid USD: Veda BoringVault `liquidUSD`, priced in USDC by its accountant. Same addresses on both chains. */
const USD_VAULT: Address = '0x08c6F91e2B681FaF5e17227F2a44C307b3C1364C'
const USD_ACCOUNTANT: Address = '0xc315D6e14DDCDC7407784e2Caf815d131Bc1D3E7'
const USD_CHAINS: number[] = [mainnet.id, optimism.id]

/** Liquid EUR: Midas token `weEUR` and the feed of its price in euros. */
const EUR_TOKEN: Address = '0xcC476B1a49bcDf5192561e87b6Fb8ea78aa28C13'
const EUR_ORACLE: Address = '0x01b910C1aa51cdC4a2a84d76CB255C4974Bf8A19'
/** What the oracle says it prices: anything else and the price may not be in euros. */
const EUR_ORACLE_DESCRIPTION = 'weEUR/EUR'

/** Window of the share price growth both APYs are computed from. */
const APY_WINDOW_SECONDS = 30 * 86_400
/** The Midas price is set on Mondays and Fridays: older than this, the feed has stopped. */
const MAX_PRICE_AGE_SECONDS = 10 * 86_400
/** Past prices read to find the start of the window: two months even with one price a day. */
const ROUNDS_READ = 60
const SECONDS_PER_YEAR = 31_536_000

const tokenAbi = parseAbi(['function decimals() view returns (uint8)'])
const oracleAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function getRoundData(uint80) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
])

async function fetchUsdVault(ctx: AdapterContext, chainId: number): Promise<Opportunity> {
  const client = ctx.getClient(chainId)
  const [decimals, { sharePrice, apy }] = await Promise.all([
    client.readContract({ address: USD_VAULT, abi: tokenAbi, functionName: 'decimals' }),
    readVedaSharePrice(client, USD_ACCOUNTANT, APY_WINDOW_SECONDS),
  ])
  return {
    id: `etherfi-liquid-usd-${chainId}`,
    symbol: 'USDC',
    platform: 'etherfi',
    poolName: 'Liquid USD (30d APY)',
    chainId,
    type: 'onchain',
    apy,
    rateToPrincipal: sharePrice, // USDC per 1 liquidUSD
    poolTokenDecimals: decimals,
    poolTokenAddress: USD_VAULT,
    poolAddress: USD_VAULT,
    metadata: { link: 'https://www.ether.fi/app/cash/earn/liquid/usd-yield' },
  }
}

async function fetchEurVault(ctx: AdapterContext): Promise<Opportunity> {
  const client = ctx.getClient(optimism.id)
  const oracle = { address: EUR_ORACLE, abi: oracleAbi } as const
  const [decimals, priceDecimals, description, latest] = await Promise.all([
    client.readContract({ address: EUR_TOKEN, abi: tokenAbi, functionName: 'decimals' }),
    client.readContract({ ...oracle, functionName: 'decimals' }),
    client.readContract({ ...oracle, functionName: 'description' }),
    client.readContract({ ...oracle, functionName: 'latestRoundData' }),
  ])
  assertShape(description === EUR_ORACLE_DESCRIPTION, `oracle prices ${description}, not ${EUR_ORACLE_DESCRIPTION}`, EUR_ORACLE)
  const [roundId, price, , updatedAt] = latest
  const age = Date.now() / 1000 - Number(updatedAt)
  assertShape(price > BigInt(0) && age <= MAX_PRICE_AGE_SECONDS, `unusable price ${price} of ${new Date(Number(updatedAt) * 1000).toISOString()}`, EUR_ORACLE)

  // Newest first. Rounds start at 1.
  const count = Number(roundId) - 1 < ROUNDS_READ ? Number(roundId) - 1 : ROUNDS_READ
  const rounds = await client.multicall({
    contracts: Array.from({ length: count }, (_, i) => ({ ...oracle, functionName: 'getRoundData' as const, args: [roundId - BigInt(i + 1)] as const })),
    allowFailure: false,
  })
  // The last price set at least a window before the latest one: the growth is measured between two real prices,
  // over the time between them, so the daily or twice-weekly steps don't distort it.
  const start = rounds.find(([, , , time]) => Number(updatedAt - time) >= APY_WINDOW_SECONDS)
  assertShape(start && start[1] > BigInt(0), `no price ${APY_WINDOW_SECONDS / 86_400} days before the latest`, EUR_ORACLE)

  return {
    id: `etherfi-liquid-eur-${optimism.id}`,
    // The asset deposited and paid back. Its symbol is what makes the position count as euros.
    symbol: 'EURC',
    platform: 'etherfi',
    poolName: 'Liquid EUR (30d APY)',
    chainId: optimism.id,
    type: 'onchain',
    apy: Math.pow(Number(price) / Number(start[1]), SECONDS_PER_YEAR / Number(updatedAt - start[3])) - 1,
    rateToPrincipal: Number(formatUnits(price, priceDecimals)), // EUR per 1 weEUR
    poolTokenDecimals: decimals,
    poolTokenAddress: EUR_TOKEN,
    poolAddress: EUR_TOKEN,
    metadata: { link: 'https://www.ether.fi/app/cash/earn/liquid/eur-yield' },
  }
}

/** ether.fi Liquid USD (Ethereum, Optimism) and Liquid EUR (Optimism). All on-chain reads. */
export const etherfiLiquidAdapter: ProtocolAdapter = {
  id: 'etherfi-liquid',
  protocol: 'etherfi',
  sources: [`${mainnet.id},${optimism.id}:${USD_ACCOUNTANT} getRate`, `${optimism.id}:${EUR_ORACLE} latestRoundData`],
  expect: { minOpportunities: 3 },
  async fetchOpportunities(ctx) {
    const vaults = [
      ...USD_CHAINS.map(chainId => ({ chainId, fetch: () => fetchUsdVault(ctx, chainId) })),
      { chainId: optimism.id as number, fetch: () => fetchEurVault(ctx) },
    ].filter(vault => ctx.chainIds.includes(vault.chainId))

    // Per vault and chain, not `perChain`: a stopped EUR feed must not drop Liquid USD on the same chain.
    const results = await Promise.allSettled(vaults.map(vault => vault.fetch()))
    const opportunities: Opportunity[] = []
    const partialFailures: AdapterResult['partialFailures'] = []
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') opportunities.push(result.value)
      else partialFailures.push({ chainId: vaults[i].chainId, error: toAdapterError(result.reason) })
    })
    if (vaults.length > 0 && opportunities.length === 0) throw partialFailures[0].error
    return { opportunities, partialFailures }
  },
}
