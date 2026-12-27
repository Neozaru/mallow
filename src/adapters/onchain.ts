import { erc20Abi, type Address, type ContractFunctionParameters, type PublicClient } from 'viem'
import { toAdapterError } from './errors'
import type { AdapterContext } from './types'

type CallResult = { status: 'success'; result: unknown } | { status: 'failure'; error: Error }

/**
 * multicall with allowFailure, or individual reads on chains without multicall3 in viem's
 * chain config (e.g. Plasma), like wagmi's readContracts does.
 */
export async function multicallAllowFailure(client: PublicClient, contracts: ContractFunctionParameters[]): Promise<CallResult[]> {
  if (contracts.length === 0) return []
  if (client.chain?.contracts?.multicall3) {
    return await client.multicall({ contracts, allowFailure: true }) as CallResult[]
  }
  const settled = await Promise.allSettled(contracts.map(c => client.readContract(c)))
  return settled.map(r => r.status === 'fulfilled'
    ? { status: 'success' as const, result: r.value }
    : { status: 'failure' as const, error: r.reason as Error })
}

/**
 * Batched decimals() reads on one chain. Addresses whose read fails are absent from the
 * returned map: the caller decides the fallback. Throws if the RPC answered none of them.
 */
export async function readDecimals(ctx: Pick<AdapterContext, 'getClient'>, chainId: number, addresses: Address[]): Promise<Map<string, number>> {
  const unique = [...new Set(addresses.map(a => a.toLowerCase() as Address))]
  const results = await multicallAllowFailure(
    ctx.getClient(chainId),
    unique.map(address => ({ address, abi: erc20Abi, functionName: 'decimals' }))
  )
  const errors = results.flatMap(r => r.status === 'failure' ? [toAdapterError(r.error)] : [])
  if (errors.length > 0 && errors.length === results.length && errors.every(e => e.kind === 'transient')) {
    throw errors[0]
  }
  const decimals = new Map<string, number>()
  results.forEach((r, i) => {
    if (r.status === 'success') decimals.set(unique[i], Number(r.result))
  })
  return decimals
}
