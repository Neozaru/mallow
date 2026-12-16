import stablecoins from '@/constants/stablecoins'
import { formatUnits, parseUnits } from 'viem'

// Kraken response shapes (only the fields we read). Amounts are decimal strings.
export type KrakenBalanceResult = { [asset: string]: string }

export type KrakenAllocation = {
  strategy_id: string
  native_asset: string
  amount_allocated: { total: { native: string } }
}

export type KrakenStrategy = {
  id: string
  asset: string
  lock_type: { type: string; duration_months?: number | string }
  apr_estimate?: { low: string; high: string }
  yield_source?: { type: string }
}

// Kraken amounts have at most 10 decimals: 18 keeps every digit.
const DECIMALS = 18

// Amount string -> base units. A missing or malformed amount counts as 0 instead of throwing,
// so one bad field can't hide every other Kraken row.
const parseAmount = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value.trim())) return BigInt(0)
  return parseUnits(value.trim(), DECIMALS)
}

const fiat = ['EUR', 'USD']
const supported = new Set([...stablecoins, ...fiat])

// ZEUR -> EUR, ZUSD -> USD. Other assets keep their name.
export const normalizeKrakenAsset = (asset: string) =>
  /^Z(EUR|USD)$/.test(asset) ? asset.slice(1) : asset

const isAutoEarn = (s: KrakenStrategy | undefined) =>
  s?.lock_type.type === 'flex' && s.yield_source?.type === 'opt_in_rewards'

// Strategies that Earn/Allocations lists but Earn/Strategies doesn't (so no name nor rate in the
// API). ES34MZX is the EURC vault (Bitwise Diversified, Veda on Ink): rate from the Kraken UI,
// hardcoded on Neozaru's decision. The API rate wins if the strategy ever appears there.
// TODO(revisit by 2027-03-16): rate read from the Kraken UI on 2026-12-16 (3.25 %). It goes stale
// silently: check it again, or read it on-chain from the Veda vault on Ink.
const UNLISTED_STRATEGIES: Record<string, { name: string; apy: number }> = {
  'ES34MZX-BAFNF-4S4P3W': { name: 'Bitwise Diversified', apy: 0.0325 },
}

// The API has no strategy name: derive the one the Kraken UI shows.
const strategyName = (s: KrakenStrategy | undefined, id: string) => {
  if (!s) return UNLISTED_STRATEGIES[id]?.name ?? 'Unlisted strategy'
  const { type, duration_months } = s.lock_type
  if (type === 'timed' && duration_months) return `Fixed rate ${duration_months}M`
  if (isAutoEarn(s)) return 'Auto Earn'
  if (type === 'flex') return 'Flexible staking'
  if (type === 'instant') return 'Flexible'
  if (type === 'bonded') return 'Bonded'
  return type
}

// apr_estimate is in percent. Despite its name, it is used as an APY with no aprToApy: the Kraken UI
// labels these exact values "APY" (checked against Neozaru's account on 2026-12-16), and Kraken
// documents no compounding frequency to convert with.
const strategyApy = (s: KrakenStrategy | undefined, id: string) => {
  if (!s?.apr_estimate) return UNLISTED_STRATEGIES[id]?.apy ?? 0
  return (Number(s.apr_estimate.low) + Number(s.apr_estimate.high)) / 2 / 100
}

const position = (id: string, symbol: string, amount: bigint, poolName: string, apy: number, isSpot: boolean): YieldPositionExchange => {
  const formattedBalance = formatUnits(amount, DECIMALS)
  return {
    id,
    platform: 'kraken',
    type: 'exchange',
    symbol,
    poolName,
    apy,
    isSpot,
    balance: amount,
    formattedBalance,
    balanceUnderlying: Number(formattedBalance),
  }
}

/**
 * One position per Earn allocation (with the strategy's name and rate), plus one Spot position per
 * asset for the part of the spot balance that isn't in Auto Earn.
 * Auto Earn (flex, opt-in rewards) earns on the spot balance itself, so it is subtracted from spot
 * (clamped at 0: a spot row is never negative). Verified live on 2026-12-16 for EURC and USDC, the
 * only assets with Auto Earn on that account.
 * Suffixed balances (EURC.B, USDC.M, ...) mirror the allocations and are not counted again: only
 * the part no allocation explains (e.g. a `.F` balance with no matching allocation) gets an
 * "Earn" row with an unknown rate (0), so no funds are dropped.
 * Live data (2026-12-16): no `.F` key; EURC Auto Earn = spot EURC; EURC.B = 6M + 18M; the vault is
 * in no balance key.
 */
export function buildKrakenPositions(
  balances: KrakenBalanceResult,
  allocations: KrakenAllocation[],
  strategies: KrakenStrategy[],
): YieldPositionExchange[] {
  const strategyById = new Map(strategies.map(s => [s.id, s]))
  const autoEarnBySymbol = new Map<string, bigint>()
  const otherBySymbol = new Map<string, bigint>()
  const earn: YieldPositionExchange[] = []

  for (const allocation of allocations) {
    const symbol = normalizeKrakenAsset(allocation.native_asset)
    if (!supported.has(symbol)) continue
    const amount = parseAmount(allocation.amount_allocated?.total?.native)
    if (amount <= BigInt(0)) continue
    const strategy = strategyById.get(allocation.strategy_id)
    const byKind = isAutoEarn(strategy) ? autoEarnBySymbol : otherBySymbol
    byKind.set(symbol, (byKind.get(symbol) ?? BigInt(0)) + amount)
    earn.push(position(`kraken-${allocation.strategy_id}`, symbol, amount, strategyName(strategy, allocation.strategy_id), strategyApy(strategy, allocation.strategy_id), false))
  }

  const zero = BigInt(0)
  const spotBySymbol = new Map<string, bigint>()
  const suffixedBySymbol = new Map<string, bigint>()
  for (const [asset, balance] of Object.entries(balances)) {
    const [base, suffix] = asset.split('.')
    const symbol = normalizeKrakenAsset(base)
    if (!supported.has(symbol)) continue
    const bySuffix = suffix ? suffixedBySymbol : spotBySymbol
    bySuffix.set(symbol, (bySuffix.get(symbol) ?? zero) + parseAmount(balance))
  }

  const spot: YieldPositionExchange[] = []
  for (const [symbol, balance] of spotBySymbol) {
    const amount = balance - (autoEarnBySymbol.get(symbol) ?? zero)
    if (amount > zero) spot.push(position(`kraken-spot-${symbol}`, symbol, amount, 'Spot', 0, true))
  }

  // What a suffixed balance may mirror: every non-Auto Earn allocation, plus the part of Auto Earn
  // that the spot balance doesn't hold.
  const unmatched: YieldPositionExchange[] = []
  for (const [symbol, suffixed] of suffixedBySymbol) {
    const autoEarnOutsideSpot = (autoEarnBySymbol.get(symbol) ?? zero) - (spotBySymbol.get(symbol) ?? zero)
    const explained = (otherBySymbol.get(symbol) ?? zero) + (autoEarnOutsideSpot > zero ? autoEarnOutsideSpot : zero)
    const amount = suffixed - explained
    if (amount > zero) unmatched.push(position(`kraken-earn-${symbol}`, symbol, amount, 'Earn', 0, false))
  }

  return [...earn, ...unmatched, ...spot]
}

/**
 * Fallback when the Earn endpoints fail: one row per supported balance. Unsuffixed balances are
 * Spot; suffixed ones (EURC.B, USDC.M, ...) are Earn with an unknown rate (0).
 */
export function buildKrakenBalancesOnly(balances: KrakenBalanceResult): YieldPositionExchange[] {
  const rows: YieldPositionExchange[] = []
  for (const [asset, balance] of Object.entries(balances)) {
    const [base, suffix] = asset.split('.')
    const symbol = normalizeKrakenAsset(base)
    if (!supported.has(symbol)) continue
    const amount = parseAmount(balance)
    if (amount <= BigInt(0)) continue
    rows.push(suffix
      ? position(`kraken-earn-${symbol}.${suffix}`, symbol, amount, 'Earn', 0, false)
      : position(`kraken-spot-${symbol}`, symbol, amount, 'Spot', 0, true))
  }
  return rows
}
