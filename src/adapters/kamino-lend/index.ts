import { solanaAddress } from '@/lib/solana'
import { assertShape } from '../errors'
import type { ProtocolAdapter, SolanaOpportunity } from '../types'

// Addresses and sources: docs/protocols/kamino-lend.md

const API = 'https://api.kamino.finance'
/** Main market. */
const MARKET = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF'

/**
 * Stablecoin reserves of the main market. An explicit list: the market also has volatile assets and empty reserves.
 * `decimals` of the mint (the API has none), cross-checked with getTokenSupply by the contract test.
 */
const RESERVES = [
  { symbol: 'USDC', reserve: 'D6q6wuQSrifJKZYpR1M8R4YawnLDtDsMmWM1NbBmgJ59', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  { symbol: 'USDT', reserve: 'H3t6qZ1JkguCNTi9uzVKqQ7dvt2cum4XiXWom6Gn5e5S', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
  { symbol: 'PYUSD', reserve: '2gc9Dm1eB6UgVYFBUN9bWks6Kes9PbWSaPaa9DqyvEiN', mint: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', decimals: 6 },
  { symbol: 'USDG', reserve: 'ESCkPWKHmgNE7Msf77n9yzqJd5kQVWWGy3o5Mgxhvavp', mint: '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', decimals: 6 },
  { symbol: 'USDS', reserve: 'BHUi32TrEsfN2U821G4FprKrR4hTeK4LCWtA3BFetuqA', mint: 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', decimals: 6 },
]

type ApiReserve = {
  reserve: string;
  liquidityTokenMint: string;
  supplyApy: string; // APY, decimal fraction, without token rewards
}

/** Kamino Lend: stablecoin reserves of the main market, from Kamino's public API. Token rewards are not counted. */
export const kaminoLendAdapter: ProtocolAdapter = {
  id: 'kamino-lend',
  protocol: 'kamino',
  sources: [`${API}/kamino-market/${MARKET}/reserves/metrics`],
  async fetchOpportunities(ctx) {
    const url = `${API}/kamino-market/${MARKET}/reserves/metrics`
    const body = await ctx.fetchJson<ApiReserve[]>(url)
    assertShape(Array.isArray(body), 'not a list of reserves', url)

    const opportunities = RESERVES.map(({ symbol, reserve, mint, decimals }): SolanaOpportunity => {
      const found = body.find(r => r.reserve === reserve)
      assertShape(found, `reserve ${reserve} missing`, url)
      assertShape(found.liquidityTokenMint === mint && typeof found.supplyApy === 'string' && /^\d+(\.\d+)?(e-?\d+)?$/.test(found.supplyApy),
        `reserve ${reserve}: liquidityTokenMint / supplyApy`, url)
      return {
        id: `kamino-${symbol.toLowerCase()}-solana`,
        symbol,
        platform: 'kamino',
        poolName: `Kamino ${symbol}`,
        chainId: 'solana',
        apy: Number(found.supplyApy),
        // No receipt token: a deposit is counted in the underlying, and the reserve is the pool.
        rateToPrincipal: 1,
        poolTokenDecimals: decimals,
        poolTokenAddress: solanaAddress(mint),
        poolAddress: solanaAddress(reserve),
        type: 'onchain',
        metadata: { link: `https://kamino.com/borrow/reserve/${MARKET}/${reserve}` },
      }
    })
    return { opportunities, partialFailures: [] }
  },
}
