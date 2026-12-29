import { parseUnits } from 'viem'
import { solanaAddress } from '@/lib/solana'
import { assertShape } from '../errors'
import type { BaseAdapterContext, ProtocolAdapter, SolanaAccountPosition, SolanaOpportunity } from '../types'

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

type ApiObligation = {
  state: { deposits: { depositReserve: string; depositedAmount: string }[] }; // receipt (cToken) base units
}

type ApiReserveStats = {
  token: string; // underlying mint
  tokensPerCToken: string; // underlying per receipt token, both with the mint's decimals
}

/**
 * Deposits of the listed reserves, in underlying base units. They are in the wallet's obligations, not in the wallet,
 * and counted in receipt units: × the reserve's exchange rate. Debt is not subtracted (ADR 0016, question 5).
 */
async function fetchSolanaPositions(ctx: BaseAdapterContext, accounts: SolanaAddress[]): Promise<SolanaAccountPosition[]> {
  const listed = new Set(RESERVES.map(r => r.reserve))
  // Per account: reserve → receipt units, summed over its obligations.
  const deposits = await Promise.all(accounts.map(async account => {
    const url = `${API}/kamino-market/${MARKET}/users/${account}/obligations`
    const obligations = await ctx.fetchJson<ApiObligation[]>(url)
    assertShape(Array.isArray(obligations), 'not a list of obligations', url)
    const shares = new Map<string, bigint>()
    for (const obligation of obligations) {
      assertShape(Array.isArray(obligation?.state?.deposits), 'obligation without state.deposits', url)
      for (const { depositReserve, depositedAmount } of obligation.state.deposits) {
        assertShape(typeof depositReserve === 'string' && /^\d+$/.test(depositedAmount), 'deposit: depositReserve / depositedAmount', url)
        const amount = BigInt(depositedAmount)
        // Empty slots and other reserves are left out.
        if (!listed.has(depositReserve) || amount === BigInt(0)) continue
        shares.set(depositReserve, (shares.get(depositReserve) ?? BigInt(0)) + amount)
      }
    }
    return shares
  }))

  // Exchange rates of the reserves someone holds, scaled by 1e18.
  const held = [...new Set(deposits.flatMap(shares => [...shares.keys()]))]
  const rates = new Map(await Promise.all(held.map(async reserve => {
    const url = `${API}/reserves/${reserve}/stats`
    const stats = await ctx.fetchJson<ApiReserveStats>(url)
    assertShape(stats?.token === RESERVES.find(r => r.reserve === reserve)!.mint
      && typeof stats.tokensPerCToken === 'string' && /^\d+(\.\d+)?$/.test(stats.tokensPerCToken),
    `reserve ${reserve}: token / tokensPerCToken`, url)
    const rate = Number(stats.tokensPerCToken)
    assertShape(rate >= 1e-3 && rate <= 1e3, `reserve ${reserve}: tokensPerCToken ${rate} outside [0.001, 1000]`, url)
    return [reserve, parseUnits(stats.tokensPerCToken, 18)] as const
  })))

  return accounts.flatMap((accountAddress, i) => [...deposits[i]].map(([reserve, shares]) => ({
    accountAddress,
    poolAddress: solanaAddress(reserve),
    balance: shares * rates.get(reserve)! / BigInt(10) ** BigInt(18),
  })))
}

/** Kamino Lend: stablecoin reserves of the main market, from Kamino's public API. Token rewards are not counted. */
export const kaminoLendAdapter: ProtocolAdapter = {
  id: 'kamino-lend',
  protocol: 'kamino',
  sources: [
    `${API}/kamino-market/${MARKET}/reserves/metrics`,
    `${API}/kamino-market/${MARKET}/users/{wallet}/obligations`,
    `${API}/reserves/{reserve}/stats`,
  ],
  fetchSolanaPositions,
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
