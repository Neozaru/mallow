import { formatUnits, type Address } from 'viem'
import { arbitrum, mainnet, plasma } from 'viem/chains'
import { assertShape } from '../errors'
import { perChain } from '../run'
import type { AdapterContext, Opportunity, ProtocolAdapter } from '../types'
import { aprToApy } from '../units'

// Addresses and sources: docs/protocols/fluid-lending.md

const API = 'https://api.fluid.instadapp.io/v2/lending'

/** Stablecoin fTokens (ERC-4626). An explicit list: the API also returns volatile assets and wrappers. */
const FTOKENS: { id: string; chainId: number; symbol: string; address: Address }[] = [
  { id: 'fluid-usdc-1', chainId: mainnet.id, symbol: 'USDC', address: '0x9Fb7b4477576Fe5B32be4C1843aFB1e55F251B33' },
  { id: 'fluid-usdt-1', chainId: mainnet.id, symbol: 'USDT', address: '0x5C20B550819128074FD538Edf79791733ccEdd18' },
  { id: 'fluid-gho-1', chainId: mainnet.id, symbol: 'GHO', address: '0x6A29A46E21C730DcA1d8b23d637c101cec605C5B' },
  { id: 'fluid-usdc-42161', chainId: arbitrum.id, symbol: 'USDC', address: '0x1A996cb54bb95462040408C06122D45D6Cdb6096' },
  { id: 'fluid-usdt-42161', chainId: arbitrum.id, symbol: 'USD₮0', address: '0x4A03F37e7d3fC243e3f99341d36f4b829BEe5E03' },
  { id: 'fluid-gho-42161', chainId: arbitrum.id, symbol: 'GHO', address: '0x037dFf1C12805707d7c29F163E0F09fC9102657A' },
  { id: 'fluid-usdt0-9745', chainId: plasma.id, symbol: 'USDT0', address: '0x1DD4b13fcAE900C60a350589BE8052959D2Ed27B' },
  { id: 'fluid-gho-9745', chainId: plasma.id, symbol: 'GHO', address: '0x96D7478219bFCc9B5d25F08ccb983815ee9D05e2' },
]

type ApiFToken = {
  address: string;
  decimals: number;
  asset: { decimals: number };
  totalRate: string; // APR in basis points (supply + native rewards)
  convertToAssets: string; // raw underlying for 1 whole fToken
}

const isUintString = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value)

async function fetchChain(ctx: AdapterContext, chainId: number): Promise<Opportunity[]> {
  const url = `${API}/${chainId}/tokens`
  const body = await ctx.fetchJson<{ data: ApiFToken[] }>(url)
  assertShape(Array.isArray(body?.data), 'data missing', url)

  return FTOKENS.filter(f => f.chainId === chainId).map(({ address, symbol, id }): Opportunity => {
    const token = body.data.find(t => t.address?.toLowerCase() === address.toLowerCase())
    assertShape(token, `fToken ${address} missing`, url)
    assertShape(Number.isInteger(token.decimals) && Number.isInteger(token.asset?.decimals)
      && isUintString(token.totalRate) && isUintString(token.convertToAssets),
    `fToken ${address}: decimals / asset.decimals / totalRate / convertToAssets`, url)
    return {
      id,
      symbol,
      platform: 'fluid',
      poolName: `Fluid ${symbol}`,
      chainId,
      apy: aprToApy(Number(token.totalRate) / 10_000),
      rateToPrincipal: Number(formatUnits(BigInt(token.convertToAssets), token.asset.decimals)),
      poolTokenDecimals: token.decimals,
      poolTokenAddress: address,
      poolAddress: address,
      type: 'onchain',
      metadata: { link: `https://fluid.io/${chainId}/lending` },
    }
  })
}

/** Fluid Lending: stablecoin fTokens, from Fluid's public API. Merkle (claimable) rewards are not counted. */
export const fluidLendingAdapter: ProtocolAdapter = {
  id: 'fluid-lending',
  protocol: 'fluid',
  sources: [`${API}/{chainId}/tokens`],
  async fetchOpportunities(ctx) {
    const chainIds = [...new Set(FTOKENS.map(f => f.chainId))].filter(chainId => ctx.chainIds.includes(chainId))
    const { items, partialFailures } = await perChain(chainIds, chainId => fetchChain(ctx, chainId))
    return { opportunities: items, partialFailures }
  },
}
