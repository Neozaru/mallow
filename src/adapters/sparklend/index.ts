import { erc20Abi, parseAbi, type Address } from 'viem'
import { mainnet } from 'viem/chains'
import { isStablecoin } from '@/lib/isStablecoin'
import { assertShape } from '../errors'
import { rayAprToApy } from '../units'
import type { Opportunity, ProtocolAdapter } from '../types'

// Addresses and sources: docs/protocols/sparklend.md
const ADDRESSES_PROVIDER: Address = '0x02C3eA4e34C0cBd694D2adFa2c690EECbC1793eE'

// Savings wrappers: their yield comes from the wrapper's rate, which SparkLend's supply rate doesn't include.
const EXCLUDED_SYMBOLS = ['sDAI']

const providerAbi = parseAbi([
  'function getPool() view returns (address)',
  'function getPoolDataProvider() view returns (address)',
])

const dataProviderAbi = parseAbi([
  'struct TokenData { string symbol; address tokenAddress; }',
  'function getAllReservesTokens() view returns (TokenData[])',
  'function getReserveTokensAddresses(address asset) view returns (address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress)',
  'function getReserveData(address asset) view returns (uint256 unbacked, uint256 accruedToTreasuryScaled, uint256 totalAToken, uint256 totalStableDebt, uint256 totalVariableDebt, uint256 liquidityRate, uint256 variableBorrowRate, uint256 stableBorrowRate, uint256 averageStableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex, uint40 lastUpdateTimestamp)',
])

/**
 * SparkLend supply (Aave v3 fork), Ethereum only. All on-chain reads.
 * APY = the reserve's supply rate (`liquidityRate`, a ray APR); no reward tokens.
 */
export const sparkLendAdapter: ProtocolAdapter = {
  id: 'sparklend',
  protocol: 'spark',
  sources: [`${mainnet.id}:${ADDRESSES_PROVIDER} PoolDataProvider getReserveData`],
  async fetchOpportunities(ctx) {
    const chainId = mainnet.id
    if (!ctx.chainIds.includes(chainId)) {
      return { opportunities: [], partialFailures: [] }
    }
    const client = ctx.getClient(chainId)
    const [pool, dataProvider] = await client.multicall({
      contracts: [
        { address: ADDRESSES_PROVIDER, abi: providerAbi, functionName: 'getPool' },
        { address: ADDRESSES_PROVIDER, abi: providerAbi, functionName: 'getPoolDataProvider' },
      ],
      allowFailure: false,
    })
    const allReserves = await client.readContract({ address: dataProvider, abi: dataProviderAbi, functionName: 'getAllReservesTokens' })
    const reserves = allReserves.filter(r => isStablecoin(r.symbol) && !EXCLUDED_SYMBOLS.includes(r.symbol))
    assertShape(reserves.length > 0, `no stablecoin reserve among ${allReserves.length} reserves`, dataProvider)

    const opportunities = await Promise.all(reserves.map(async ({ symbol, tokenAddress }): Promise<Opportunity> => {
      const [tokens, data] = await client.multicall({
        contracts: [
          { address: dataProvider, abi: dataProviderAbi, functionName: 'getReserveTokensAddresses', args: [tokenAddress] },
          { address: dataProvider, abi: dataProviderAbi, functionName: 'getReserveData', args: [tokenAddress] },
        ],
        allowFailure: false,
      })
      const spToken = tokens[0]
      const liquidityRate = data[5]
      const decimals = await client.readContract({ address: spToken, abi: erc20Abi, functionName: 'decimals' })
      return {
        id: `sparklend-${symbol.toLowerCase()}-${chainId}`,
        symbol,
        poolTokenAddress: spToken,
        poolAddress: pool,
        poolTokenDecimals: decimals,
        platform: 'spark',
        poolName: `SparkLend ${symbol}`,
        chainId,
        apy: rayAprToApy(liquidityRate),
        rateToPrincipal: 1, // spTokens rebase
        type: 'onchain',
        metadata: { link: `https://app.spark.fi/markets/${chainId}/${tokenAddress}` },
      }
    }))
    return { opportunities, partialFailures: [] }
  },
}
