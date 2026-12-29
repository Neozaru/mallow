/**
 * The usage counters of ADR 0020, shared by the browser and the server. What can be counted is this list and nothing
 * else: no free text, so no address, balance, email or exchange name.
 */
export const WALLET_RANGES = ['1', '2', '3', '4-5', '6-10', '11+'] as const
export type WalletRange = typeof WALLET_RANGES[number]

export const COUNTER_NAMES = [
  'day-new',
  'day-returning',
  'month-visit',
  ...WALLET_RANGES.map(range => `day-wallets-${range}` as const),
  ...WALLET_RANGES.map(range => `month-wallets-${range}` as const),
  'day-explore-stable',
  'day-explore-stocks',
  'day-dashboard-stable',
  'day-dashboard-stocks',
  'address-check',
] as const
export type CounterName = typeof COUNTER_NAMES[number]

export const isCounterName = (value: unknown): value is CounterName => (COUNTER_NAMES as readonly unknown[]).includes(value)

/** For a count of 1 or more. */
export function walletRange(count: number): WalletRange {
  if (count <= 3) return String(count) as WalletRange
  if (count <= 5) return '4-5'
  return count <= 10 ? '6-10' : '11+'
}

/** Days are UTC: `2026-12-29`. */
export const utcDay = (date: Date) => date.toISOString().slice(0, 10)

export function monthsBefore(day: string, months: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() - months)
  return utcDay(date)
}
