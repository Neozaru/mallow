import { formatUnits, type Address } from 'viem'

/** Position held in an opportunity, from the raw balance of poolTokenAddress of one account. */
export function positionFromBalance(opportunity: YieldOpportunityOnChain, accountAddress: Address, balance: bigint): YieldPositionOnChain
export function positionFromBalance(opportunity: YieldOpportunitySolana, accountAddress: SolanaAddress, balance: bigint): YieldPositionSolana
export function positionFromBalance(opportunity: YieldOpportunityOnChain | YieldOpportunitySolana, accountAddress: WalletAddress, balance: bigint) {
  // Set by the adapter for this chain and token: a symbol doesn't tell (USDC has 18 decimals on BNB Chain).
  const formattedBalance = formatUnits(balance, opportunity.poolTokenDecimals!)
  return {
    ...opportunity,
    accountAddress,
    balance,
    balanceUnderlying: opportunity.rateToPrincipal ? parseFloat(formattedBalance) * opportunity.rateToPrincipal : parseFloat(formattedBalance),
    formattedBalance,
  }
}
