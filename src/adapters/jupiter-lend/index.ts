import { formatUnits } from 'viem'
import { solanaAddress } from '@/lib/solana'
import { assertShape } from '../errors'
import type { ProtocolAdapter, SolanaOpportunity } from '../types'
import { aprToApy } from '../units'

// Addresses and sources: docs/protocols/jupiter-lend.md

const URL = 'https://api.jup.ag/lend/v1/earn/tokens'

/**
 * Stablecoin jlTokens (the receipt token of an Earn deposit). An explicit list: the API also returns volatile
 * assets, and USDGO, not reviewed yet.
 */
const JLTOKENS = [
  { symbol: 'USDC', jlToken: '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D', mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { symbol: 'USDT', jlToken: 'Cmn4v2wipYV41dkakDvCgFJpxhtaaKt11NyWV8pjSE8A', mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
  { symbol: 'USDS', jlToken: 'j14XLJZSVMcUYpAfajdZRpnfHUpJieZHS4aPektLWvh', mint: 'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA' },
  { symbol: 'USDG', jlToken: '9fvHrYNw1A8Evpcj7X2yy4k4fT7nNHcA9L6UsamNHAif', mint: '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH' },
  { symbol: 'EURC', jlToken: 'GcV9tEj62VncGithz4o4N9x6HWXARxuRgEAYk9zahNA8', mint: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr' },
  { symbol: 'JupUSD', jlToken: '7GxATsNMnaC88vdwd2t3mwrFuQwwGvmYPrUQ4D6FotXk', mint: 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD' },
]

type ApiToken = {
  address: string;
  decimals: number;
  assetAddress: string;
  asset: { decimals: number };
  totalRate: string; // APR in basis points (supply + rewards)
  convertToAssets: string; // raw underlying for 1 whole jlToken
}

const isUintString = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value)

/** Jupiter Lend Earn: stablecoin deposits, from Jupiter's API (no key). */
export const jupiterLendAdapter: ProtocolAdapter = {
  id: 'jupiter-lend',
  protocol: 'jupiter',
  sources: [URL],
  async fetchOpportunities(ctx) {
    const body = await ctx.fetchJson<ApiToken[]>(URL)
    assertShape(Array.isArray(body), 'not a list of tokens', URL)

    const opportunities = JLTOKENS.map(({ symbol, jlToken, mint }): SolanaOpportunity => {
      const token = body.find(t => t.address === jlToken)
      assertShape(token, `jlToken ${jlToken} missing`, URL)
      assertShape(token.assetAddress === mint && Number.isInteger(token.decimals) && Number.isInteger(token.asset?.decimals)
        && isUintString(token.totalRate) && isUintString(token.convertToAssets),
      `jlToken ${jlToken}: assetAddress / decimals / asset.decimals / totalRate / convertToAssets`, URL)
      return {
        id: `jupiter-${symbol.toLowerCase()}-solana`,
        symbol,
        platform: 'jupiter',
        poolName: `Jupiter Lend ${symbol}`,
        chainId: 'solana',
        apy: aprToApy(Number(token.totalRate) / 10_000),
        rateToPrincipal: Number(formatUnits(BigInt(token.convertToAssets), token.asset.decimals)),
        poolTokenDecimals: token.decimals,
        poolTokenAddress: solanaAddress(jlToken),
        poolAddress: solanaAddress(jlToken),
        type: 'onchain',
        metadata: { link: 'https://jup.ag/lend/earn' },
      }
    })
    return { opportunities, partialFailures: [] }
  },
}
