export const SECONDS_PER_YEAR = 31_536_000

/** APR (decimal) → APY (decimal), compounded `periodsPerYear` times. Default: per second (on-chain rates). */
export function aprToApy(apr: number, periodsPerYear = SECONDS_PER_YEAR): number {
  return Math.pow(1 + apr / periodsPerYear, periodsPerYear) - 1
}

/** Aave-style ray (1e27) APR string/number → APY decimal. */
export function rayAprToApy(rayApr: string | number | bigint): number {
  return aprToApy(Number(rayApr) / 1e27)
}
