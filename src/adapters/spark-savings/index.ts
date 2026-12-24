import { erc20Abi, formatUnits, parseAbi, type Address } from 'viem'
import { arbitrum, base, mainnet } from 'viem/chains'
import { assertShape } from '../errors'
import { perChain } from '../run'
import type { AdapterContext, Opportunity, ProtocolAdapter } from '../types'
import { aprToApy, SECONDS_PER_YEAR } from '../units'

// Addresses and sources: docs/protocols/spark-savings.md

/** Spark Savings Vaults V2 (ERC-4626, own rate `vsr`). */
const VAULTS: { id: string; chainId: number; symbol: string; address: Address; slug: string }[] = [
  { id: 'spark-usdc-1', chainId: mainnet.id, symbol: 'USDC', address: '0x28B3a8fb53B741A8Fd78c0fb9A6B2393d896a43d', slug: 'mainnet/spusdc' },
  { id: 'spark-usdt-1', chainId: mainnet.id, symbol: 'USDT', address: '0xe2e7a17dFf93280dec073C995595155283e3C372', slug: 'mainnet/spusdt' },
]

/** Bridged sUSDS (plain ERC-20, not a vault): share price and rate come from Spark's SSR oracle. */
const BRIDGED_SUSDS: { id: string; chainId: number; address: Address; oracle: Address; slug: string }[] = [
  {
    id: 'spark-susds-42161',
    chainId: arbitrum.id,
    address: '0xdDb46999F8891663a8F2828d25298f70416d7610',
    oracle: '0xEE2816c1E1eed14d444552654Ed3027abC033A36',
    slug: 'arbitrum/susds',
  },
  {
    id: 'spark-susds-8453',
    chainId: base.id,
    address: '0x5875eEE11Cf8398102FdAd704C9E96607675467a',
    oracle: '0x65d946e533748A998B1f0E430803e39A6388f7a1',
    slug: 'base/susds',
  },
]

const vaultAbi = parseAbi([
  'function asset() view returns (address)',
  'function decimals() view returns (uint8)',
  'function vsr() view returns (uint256)',
  'function convertToAssets(uint256 shares) view returns (uint256)',
])

const oracleAbi = parseAbi([
  'function getSSR() view returns (uint256)',
  'function getConversionRate() view returns (uint256)',
])

const RAY = BigInt('1000000000000000000000000000')
// Shares priced at once: one 6-decimals share would only give 6 digits of the share price.
const PRICED_SHARES = 1_000_000

/** Per-second compounding factor in RAY (`vsr`, `ssr`) → compounded APY. */
function rayPerSecondToApy(rate: bigint, source: string): number {
  assertShape(rate >= RAY, `rate ${rate} is below 1 RAY`, source)
  return aprToApy(Number(rate - RAY) / 1e27 * SECONDS_PER_YEAR)
}

type Pool = Pick<Opportunity, 'id' | 'symbol' | 'poolName' | 'chainId' | 'apy' | 'rateToPrincipal' | 'poolTokenDecimals'>
  & { address: Address; slug: string }

function toOpportunity({ address, slug, ...pool }: Pool): Opportunity {
  return {
    ...pool,
    platform: 'spark',
    type: 'onchain',
    poolTokenAddress: address,
    poolAddress: address,
    metadata: { link: `https://app.spark.fi/savings/${slug}` },
  }
}

async function fetchVaults(ctx: AdapterContext, chainId: number): Promise<Opportunity[]> {
  const client = ctx.getClient(chainId)
  return Promise.all(VAULTS.filter(v => v.chainId === chainId).map(async ({ address, symbol, ...vault }) => {
    const [asset, decimals, vsr] = await client.multicall({
      contracts: [
        { address, abi: vaultAbi, functionName: 'asset' },
        { address, abi: vaultAbi, functionName: 'decimals' },
        { address, abi: vaultAbi, functionName: 'vsr' },
      ],
      allowFailure: false,
    })
    const [assetDecimals, assets] = await client.multicall({
      contracts: [
        { address: asset, abi: erc20Abi, functionName: 'decimals' },
        { address, abi: vaultAbi, functionName: 'convertToAssets', args: [BigInt(PRICED_SHARES) * BigInt(10) ** BigInt(decimals)] },
      ],
      allowFailure: false,
    })
    return toOpportunity({
      ...vault,
      address,
      symbol,
      poolName: `Savings ${symbol}`,
      apy: rayPerSecondToApy(vsr, `${address} vsr`),
      rateToPrincipal: Number(formatUnits(assets, assetDecimals)) / PRICED_SHARES,
      poolTokenDecimals: decimals,
    })
  }))
}

async function fetchBridgedSusds(ctx: AdapterContext, chainId: number): Promise<Opportunity[]> {
  const client = ctx.getClient(chainId)
  return Promise.all(BRIDGED_SUSDS.filter(s => s.chainId === chainId).map(async ({ oracle, address, ...pool }) => {
    const [decimals, ssr, conversionRate] = await client.multicall({
      contracts: [
        { address, abi: erc20Abi, functionName: 'decimals' },
        { address: oracle, abi: oracleAbi, functionName: 'getSSR' },
        { address: oracle, abi: oracleAbi, functionName: 'getConversionRate' },
      ],
      allowFailure: false,
    })
    return toOpportunity({
      ...pool,
      address,
      symbol: 'USDS',
      poolName: 'sUSDS',
      apy: rayPerSecondToApy(ssr, `${oracle} getSSR`),
      rateToPrincipal: Number(conversionRate) / 1e27, // USDS per 1 sUSDS
      poolTokenDecimals: decimals,
    })
  }))
}

/**
 * Spark Savings: spUSDC / spUSDT vaults on Ethereum, sUSDS on Arbitrum and Base. All on-chain reads.
 * sUSDS on Ethereum is Sky's own vault (sky-ssr adapter), not repeated here.
 */
export const sparkSavingsAdapter: ProtocolAdapter = {
  id: 'spark-savings',
  protocol: 'spark',
  sources: [
    ...VAULTS.map(v => `${v.chainId}:${v.address} vsr/convertToAssets`),
    ...BRIDGED_SUSDS.map(s => `${s.chainId}:${s.oracle} getSSR/getConversionRate`),
  ],
  async fetchOpportunities(ctx) {
    const chainIds = [...new Set([...VAULTS, ...BRIDGED_SUSDS].map(p => p.chainId))]
      .filter(chainId => ctx.chainIds.includes(chainId))
    const { items, partialFailures } = await perChain(chainIds, async chainId => [
      ...await fetchVaults(ctx, chainId),
      ...await fetchBridgedSusds(ctx, chainId),
    ])
    return { opportunities: items, partialFailures }
  },
}
