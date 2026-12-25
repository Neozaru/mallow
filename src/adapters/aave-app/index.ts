import { parseAbi, type Address } from 'viem'
import { arbitrum } from 'viem/chains'
import { assertShape } from '../errors'
import type { AccountPosition, BaseAdapterContext, ProtocolAdapter } from '../types'
import { aprToApy, SECONDS_PER_YEAR } from '../units'

// Addresses and sources: docs/protocols/aave-app.md. Design: docs/decisions/0009-per-account-positions.md

/** Aave App savings: Aave Stable Vault `ASV-USD` on Arbitrum. Balances are USD amounts. */
const VAULT: Address = '0x893cd19936E606B6bEaB03580Af4518Ec2BD0599'
const VAULT_DECIMALS = 27
const RAY = BigInt(10) ** BigInt(27)

const vaultAbi = parseAbi([
  'struct SubVaultData { uint256 perSecondRate; uint256 id; }',
  'function decimals() view returns (uint8)',
  'function getUserBalance(address user) view returns (uint256)',
  'function getUserSubVault(address user) view returns (SubVaultData)',
  'function getActiveSubVaults() view returns (SubVaultData[])',
])

/** Sub-vault `perSecondRate` (per-second factor in RAY: 1e27 = 0 %) → compounded APY. */
export function perSecondRateToApy(rate: bigint): number {
  assertShape(rate >= RAY, `perSecondRate ${rate} is below 1 RAY`, VAULT)
  const apy = aprToApy(Number(rate - RAY) / 1e27 * SECONDS_PER_YEAR)
  assertShape(apy <= 1, `APY ${apy} outside [0, 1]`, VAULT)
  return apy
}

async function fetchPositions(ctx: BaseAdapterContext, accounts: Address[]): Promise<AccountPosition[]> {
  if (!ctx.chainIds.includes(arbitrum.id) || accounts.length === 0) return []
  const client = ctx.getClient(arbitrum.id)
  const [decimals, balances, subVaults] = await Promise.all([
    client.readContract({ address: VAULT, abi: vaultAbi, functionName: 'decimals' }),
    client.multicall({
      contracts: accounts.map(account => ({ address: VAULT, abi: vaultAbi, functionName: 'getUserBalance' as const, args: [account] as const })),
      allowFailure: false,
    }),
    client.multicall({
      contracts: accounts.map(account => ({ address: VAULT, abi: vaultAbi, functionName: 'getUserSubVault' as const, args: [account] as const })),
      allowFailure: false,
    }),
  ])
  return accounts.flatMap((accountAddress, i) => {
    // An account without a position has rate 0: skipped before the rate is read.
    if (balances[i] === BigInt(0)) return []
    return [{
      accountAddress,
      chainId: arbitrum.id,
      poolTokenAddress: VAULT,
      balance: balances[i],
      poolTokenDecimals: decimals,
      apy: perSecondRateToApy(subVaults[i].perSecondRate),
    }]
  })
}

/**
 * Aave App savings. The rate depends on the account, so there is no public opportunity (no Explore
 * row): positions are read per account. All on-chain reads.
 */
export const aaveAppAdapter: ProtocolAdapter = {
  id: 'aave-app',
  protocol: 'aave',
  sources: [`${arbitrum.id}:${VAULT} getUserBalance/getUserSubVault`],
  listed: false,
  expect: { minOpportunities: 0 },
  /** Returns no rows, but checks the vault still answers as fetchPositions expects. */
  async fetchOpportunities(ctx) {
    if (ctx.chainIds.includes(arbitrum.id)) {
      const [decimals, subVaults] = await ctx.getClient(arbitrum.id).multicall({
        contracts: [
          { address: VAULT, abi: vaultAbi, functionName: 'decimals' },
          { address: VAULT, abi: vaultAbi, functionName: 'getActiveSubVaults' },
        ],
        allowFailure: false,
      })
      assertShape(decimals === VAULT_DECIMALS, `decimals() is ${decimals}, expected ${VAULT_DECIMALS}`, VAULT)
      assertShape(subVaults.length > 0, 'no active sub-vault', VAULT)
      subVaults.forEach(({ perSecondRate }) => perSecondRateToApy(perSecondRate))
    }
    return { opportunities: [], partialFailures: [] }
  },
  fetchPositions,
}
