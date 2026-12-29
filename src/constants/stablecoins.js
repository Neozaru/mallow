const stablecoins = [
  'USDT',
  'USDT0',
  'USD₮0',
  'DAI',
  'USDC',
  'USDC.e',
  'USDCe',
  'arbUSDCe',
  'GHO',
  'EURC',
  'EURe',
  'stkGHO',
  'WXDAI',
  'sDAI',
  'USDS',
  'USD0',
  'JPYC',
  'mUSD',
]

/**
 * Known on Solana only for now (ADR 0016). Not in the list above: the EVM adapters and exchange reads would start
 * showing them, and `getTokenDecimals` would read them with 18 decimals.
 */
export const solanaOnlyStablecoins = [
  'PYUSD',
  'USDG',
  'JupUSD',
]

export default stablecoins
