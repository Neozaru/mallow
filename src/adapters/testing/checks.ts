import { erc20Abi } from 'viem'
import { solanaOnlyStablecoins } from '@/constants/stablecoins'
import { isStablecoin } from '@/lib/isStablecoin'
import { isEvmOpportunity, isSolanaAddress } from '@/lib/solana'
import type { AdapterContext, AdapterResult, ProtocolAdapter } from '../types'
import { readSolanaDecimals } from './solana'

export type CheckOutcome = { failures: string[]; warnings: string[] }

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const VALID_DECIMALS = [5, 6, 8, 18] // 5: USTBL
// Wrapper prefixes in display symbols: pt (Pendle PT), stka (Aave Umbrella), a (aToken).
const SYMBOL_PREFIXES = ['pt', 'stka', 'a']
// Fund shares shown under their own symbol: not stablecoins, so kept out of the list the adapters filter on.
const FUND_SYMBOLS = ['USTBL', 'USTB']

/** True if the symbol is a known stablecoin, possibly wrapped (ptaUSDC, stkaUSDT, DAI.e). */
function isStablecoinOrWrapped(symbol: string): boolean {
  let s = symbol.split('.')[0] // bridged variants (DAI.e, USDC.e), like getOpportunityRisk
  for (;;) {
    if (isStablecoin(s)) return true
    const prefix = SYMBOL_PREFIXES.find(p => s.startsWith(p) && s.length > p.length)
    if (!prefix) return false
    s = s.slice(prefix.length)
  }
}

/** Static checks every adapter output must satisfy. See the ADR for the rationale of each range. */
export function checkResult(adapter: ProtocolAdapter, result: AdapterResult, ctx: Pick<AdapterContext, 'chainIds'>): CheckOutcome {
  const failures: string[] = []
  const warnings: string[] = []
  const { opportunities } = result
  const min = adapter.expect?.minOpportunities ?? 1
  if (opportunities.length < min) {
    failures.push(`expected at least ${min} opportunities, got ${opportunities.length}`)
  }

  const seenIds = new Set<string>()
  for (const o of opportunities) {
    const where = `[${o.id ?? '?'}]`
    const fail = (msg: string) => failures.push(`${where} ${msg}`)
    if (typeof o.id !== 'string' || !o.id) fail('id missing')
    else if (seenIds.has(o.id)) fail('duplicate id')
    seenIds.add(o.id)
    if (o.platform !== adapter.protocol) fail(`platform ${o.platform} !== ${adapter.protocol}`)
    if (o.type !== 'onchain') fail(`type ${o.type}`)
    if (o.chainId !== 'solana' && !ctx.chainIds.includes(o.chainId)) fail(`chainId ${o.chainId} not enabled`)
    const isKnownSymbol = typeof o.symbol === 'string' && (isStablecoinOrWrapped(o.symbol) || FUND_SYMBOLS.includes(o.symbol) ||
      (o.chainId === 'solana' && solanaOnlyStablecoins.includes(o.symbol)))
    if (!isKnownSymbol) fail(`symbol ${o.symbol} is not a known stablecoin`)
    if (typeof o.poolName !== 'string' || !o.poolName) fail('poolName missing')
    const isAddress = (value: string) => o.chainId === 'solana' ? isSolanaAddress(value) : ADDRESS_RE.test(value)
    if (!isAddress(o.poolTokenAddress ?? '')) fail(`poolTokenAddress ${o.poolTokenAddress}`)
    if (!isAddress(o.poolAddress ?? '')) fail(`poolAddress ${o.poolAddress}`)
    if (typeof o.apy !== 'number' || !Number.isFinite(o.apy) || o.apy < 0 || o.apy > 1) fail(`apy ${o.apy} outside [0, 1] (must be a decimal fraction)`)
    else if (o.apy > 0.5) warnings.push(`${where} apy ${o.apy} > 50 %`)
    // Hard bounds catch unit/scale bugs (1e6, 1e12, 1e18 factors); the narrow band only warns because
    // real share prices can be unusual (e.g. a small Beefy vault at 9 USDS per share).
    if (typeof o.rateToPrincipal !== 'number' || !Number.isFinite(o.rateToPrincipal) || o.rateToPrincipal < 1e-3 || o.rateToPrincipal > 1e3) {
      fail(`rateToPrincipal ${String(o.rateToPrincipal)} outside [0.001, 1000] (scale bug?)`)
    } else if (o.rateToPrincipal < 0.5 || o.rateToPrincipal > 5) {
      warnings.push(`${where} rateToPrincipal ${o.rateToPrincipal} outside [0.5, 5]`)
    }
    if (!VALID_DECIMALS.includes(o.poolTokenDecimals)) fail(`poolTokenDecimals ${o.poolTokenDecimals}`)
    if (o.expiry !== undefined && !(o.expiry instanceof Date && !isNaN(o.expiry.getTime()))) fail('expiry is not a valid Date')
    if (!o.metadata?.link?.startsWith('https://')) fail(`metadata.link ${o.metadata?.link}`)
  }
  for (const { chainId, error } of result.partialFailures) {
    warnings.push(`partial failure on chain ${chainId}: ${error.kind}: ${error.message}`)
  }
  return { failures, warnings }
}

/** Cross-check poolTokenDecimals with an on-chain decimals() read on a small sample (every mint on Solana). */
export async function checkDecimalsOnChain(result: AdapterResult, ctx: Pick<AdapterContext, 'getClient'>, sampleSize = 3): Promise<CheckOutcome> {
  const failures: string[] = []
  const warnings: string[] = []
  const unique = result.opportunities.filter((o, i, all) =>
    all.findIndex(x => x.chainId === o.chainId && x.poolTokenAddress === o.poolTokenAddress) === i
  )
  // One at a time: the public Solana RPC is rate limited.
  for (const o of unique.filter(o => o.chainId === 'solana')) {
    try {
      const decimals = await readSolanaDecimals(o.poolTokenAddress)
      if (decimals !== o.poolTokenDecimals) {
        failures.push(`[${o.id}] poolTokenDecimals ${o.poolTokenDecimals} but getTokenSupply decimals = ${decimals}`)
      }
    } catch (error) {
      warnings.push(`[${o.id}] could not read getTokenSupply: ${(error as Error).message}`)
    }
  }
  await Promise.all(unique.filter(isEvmOpportunity).slice(0, sampleSize).map(async o => {
    try {
      const decimals = await ctx.getClient(o.chainId).readContract({ address: o.poolTokenAddress, abi: erc20Abi, functionName: 'decimals' })
      if (decimals !== o.poolTokenDecimals) {
        failures.push(`[${o.id}] poolTokenDecimals ${o.poolTokenDecimals} but decimals() = ${decimals}`)
      }
    } catch (error) {
      warnings.push(`[${o.id}] could not read decimals(): ${(error as { shortMessage?: string }).shortMessage || (error as Error).message}`)
    }
  }))
  return { failures, warnings }
}
