import { describe, expect, it } from 'vitest'
import { buildKrakenBalancesOnly, buildKrakenPositions, normalizeKrakenAsset, type KrakenAllocation, type KrakenStrategy } from './krakenEarn'

// Shapes copied from real Balance / Earn/Allocations / Earn/Strategies responses (Dec 2026).
// Every amount is fake.

const balance = {
  EURC: '1500.123456', // equals the Auto Earn allocation
  'EURC.B': '3000.000002', // mirror of the 6M + 18M allocations
  USDC: '250.50000000',
  'USDC.M': '0.00000000',
  ZEUR: '42.1234',
  ZUSD: '0.0000',
  SOL: '3.0000000000',
}

const alloc = (strategy_id: string, native_asset: string, native: string, timed = false): KrakenAllocation => ({
  strategy_id,
  native_asset,
  asset_class: 'currency',
  amount_allocated: {
    ...(timed ? { timed: { native, converted: '1.0000', allocation_count: '1', allocations: [] } } : {}),
    total: { native, converted: '1.0000' },
  },
  total_rewarded: { native: '0', converted: '0.0000' },
  is_utilized: true,
} as KrakenAllocation)

const allocations: KrakenAllocation[] = [
  alloc('ESI57C2-THMA3-W3ACVV', 'EURC', '1500.123456'),
  alloc('ESPRHW7-RKKAV-VWTOEV', 'EURC', '1000.000001', true),
  alloc('ESYOW7W-RM75D-NGWAHX', 'EURC', '2000.000001', true),
  alloc('ES34MZX-BAFNF-4S4P3W', 'EURC', '900.98765'), // vault: absent from Earn/Strategies
  alloc('ES3LYYP-2YSFK-NFL3KX', 'USDC', '200.25000000'),
  alloc('ES4TNKS-MWG4P-Y3GIRT', 'SOL', '3.0000000000'),
]

const strategy = (id: string, asset: string, lock_type: KrakenStrategy['lock_type'], apr: string, yieldSource = 'opt_in_rewards'): KrakenStrategy => ({
  id,
  asset,
  asset_class: 'currency',
  lock_type,
  apr_estimate: { low: apr, high: apr },
  user_cap: '1000000.000000',
  auto_compound: { type: 'enabled' },
  yield_source: { type: yieldSource },
  can_allocate: true,
  can_deallocate: true,
  allocation_restriction_info: [],
} as KrakenStrategy)

const strategies: KrakenStrategy[] = [
  strategy('ESI57C2-THMA3-W3ACVV', 'EURC', { type: 'flex' }, '1.7500'),
  strategy('ESKAVAM-PTLWG-TTLEUV', 'EURC', { type: 'instant', payout_frequency: 604800 } as KrakenStrategy['lock_type'], '1.7500'),
  strategy('ESPRHW7-RKKAV-VWTOEV', 'EURC', { type: 'timed', duration_months: 6 }, '2.7500'),
  strategy('ESYOW7W-RM75D-NGWAHX', 'EURC', { type: 'timed', duration_months: 18 }, '3.5500'),
  strategy('ES3LYYP-2YSFK-NFL3KX', 'USDC', { type: 'flex' }, '4.2500'),
  strategy('ES4TNKS-MWG4P-Y3GIRT', 'SOL', { type: 'flex' }, '2.6630', 'staking'),
]

const rows = buildKrakenPositions(balance, allocations, strategies)
const byId = Object.fromEntries(rows.map(r => [r.id, r]))

describe('buildKrakenPositions', () => {
  it('makes one row per Earn strategy, with its name and rate', () => {
    expect(byId['kraken-ESPRHW7-RKKAV-VWTOEV']).toMatchObject({ symbol: 'EURC', poolName: 'Fixed rate 6M', apy: 0.0275, isSpot: false })
    expect(byId['kraken-ESYOW7W-RM75D-NGWAHX']).toMatchObject({ symbol: 'EURC', poolName: 'Fixed rate 18M', apy: 0.0355 })
    expect(byId['kraken-ESI57C2-THMA3-W3ACVV']).toMatchObject({ symbol: 'EURC', poolName: 'Auto Earn', apy: 0.0175 })
    expect(byId['kraken-ES3LYYP-2YSFK-NFL3KX']).toMatchObject({ symbol: 'USDC', poolName: 'Auto Earn', apy: 0.0425 })
  })

  it('keeps decimals', () => {
    expect(byId['kraken-ESPRHW7-RKKAV-VWTOEV'].formattedBalance).toBe('1000.000001')
    expect(byId['kraken-ESPRHW7-RKKAV-VWTOEV'].balanceUnderlying).toBe(1000.000001)
    expect(byId['kraken-ES34MZX-BAFNF-4S4P3W'].balanceUnderlying).toBe(900.98765)
  })

  it('uses the hardcoded rate for the vault, absent from Earn/Strategies', () => {
    expect(byId['kraken-ES34MZX-BAFNF-4S4P3W']).toMatchObject({ symbol: 'EURC', poolName: 'Bitwise Diversified', apy: 0.0325, isSpot: false })
  })

  it('prefers the API rate for the vault if Earn/Strategies ever lists it', () => {
    const listed = [...strategies, strategy('ES34MZX-BAFNF-4S4P3W', 'EURC', { type: 'flex' }, '3.0000', 'vault')]
    const vault = buildKrakenPositions(balance, allocations, listed).find(r => r.id === 'kraken-ES34MZX-BAFNF-4S4P3W')
    expect(vault?.apy).toBe(0.03)
  })

  it('shows any other unlisted strategy without a made-up rate', () => {
    const other = buildKrakenPositions({}, [alloc('ESUNKNOWN-XXXXX-XXXXXX', 'EURC', '1.000000')], [])
    expect(other[0]).toMatchObject({ poolName: 'Unlisted strategy', apy: 0 })
  })

  it('does not count suffixed balances (EURC.B) nor Auto Earn twice', () => {
    expect(byId['kraken-spot-EURC']).toBeUndefined() // all of spot EURC is in Auto Earn
    expect(rows.some(r => r.symbol.includes('.'))).toBe(false)
    expect(byId['kraken-spot-USDC']).toMatchObject({ formattedBalance: '50.25', apy: 0, isSpot: true, poolName: 'Spot' })
  })

  it('supports fiat EUR (ZEUR), skips zero balances and non-stable assets', () => {
    expect(byId['kraken-spot-EUR']).toMatchObject({ symbol: 'EUR', formattedBalance: '42.1234', isSpot: true })
    expect(byId['kraken-spot-USD']).toBeUndefined()
    expect(rows.some(r => r.symbol === 'SOL')).toBe(false)
  })

  it('normalizes Kraken fiat names', () => {
    expect(normalizeKrakenAsset('ZEUR')).toBe('EUR')
    expect(normalizeKrakenAsset('ZUSD')).toBe('USD')
    expect(normalizeKrakenAsset('EURC')).toBe('EURC')
  })
})

describe('buildKrakenBalancesOnly (Earn endpoints failed)', () => {
  const only = Object.fromEntries(buildKrakenBalancesOnly(balance).map(r => [r.id, r]))
  it('keeps spot and suffixed balances, without rates', () => {
    expect(only['kraken-spot-EURC']).toMatchObject({ symbol: 'EURC', poolName: 'Spot', apy: 0, isSpot: true, formattedBalance: '1500.123456' })
    expect(only['kraken-earn-EURC.B']).toMatchObject({ symbol: 'EURC', poolName: 'Earn', apy: 0, isSpot: false, formattedBalance: '3000.000002' })
    expect(only['kraken-spot-EUR']).toMatchObject({ symbol: 'EUR' })
    expect(only['kraken-earn-USDC.M']).toBeUndefined() // zero
    expect(Object.values(only).some(r => r.symbol === 'SOL')).toBe(false)
  })
})

describe('unmatched suffixed balances and malformed amounts', () => {
  it('keeps a .F balance that no allocation explains as Earn at 0 %', () => {
    const rows = buildKrakenPositions({ 'USDC.F': '10.5', USDC: '0' }, [], [])
    expect(rows).toEqual([expect.objectContaining({ id: 'kraken-earn-USDC', poolName: 'Earn', apy: 0, formattedBalance: '10.5' })])
  })

  it('does not count a .F mirror of Auto Earn twice', () => {
    const rows = buildKrakenPositions({ 'EURC.F': '100', EURC: '0' }, [alloc('ESI57C2-THMA3-W3ACVV', 'EURC', '100')], strategies)
    expect(rows.map(r => r.poolName)).toEqual(['Auto Earn'])
  })

  it('treats empty or malformed amounts as 0 instead of throwing', () => {
    const bad = { EURC: '', USDC: 'abc', 'EURC.B': '1e3', ZEUR: '5.5' }
    expect(() => buildKrakenBalancesOnly(bad)).not.toThrow()
    expect(buildKrakenBalancesOnly(bad).map(r => r.id)).toEqual(['kraken-spot-EUR'])
    const noTotal = [{ strategy_id: 'X', native_asset: 'EURC', amount_allocated: {} } as unknown as KrakenAllocation]
    expect(() => buildKrakenPositions(bad, noTotal, [])).not.toThrow()
  })
})
