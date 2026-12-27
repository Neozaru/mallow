import { BaseError, ContractFunctionExecutionError, HttpRequestError, ContractFunctionRevertedError } from 'viem'
import { describe, expect, it } from 'vitest'
import { toAdapterError } from '@/adapters/errors'
import { runAdapter } from '@/adapters/run'
import type { ProtocolAdapter } from '@/adapters/types'

const network = new HttpRequestError({ url: 'https://rpc.test', details: 'fetch failed' })
const contract = { abi: [], functionName: 'totalSupply' }

describe('toAdapterError: an RPC that does not answer is transient, never a broken adapter', () => {
  it('viem wraps the network error in the contract call', () => {
    expect(toAdapterError(new ContractFunctionExecutionError(network, contract)).kind).toBe('transient')
  })
  it('ethers reports it as a failed call', () => {
    const error = Object.assign(new Error('missing revert data in call exception'), { code: 'CALL_EXCEPTION', error: network })
    expect(toAdapterError(error).kind).toBe('transient')
  })
  it('a call the node did run and that failed is still a failure', () => {
    const noData = Object.assign(new Error('missing revert data in call exception'), { code: 'CALL_EXCEPTION' })
    expect(toAdapterError(noData).kind).toBe('endpoint_gone')
    const reverted = new ContractFunctionRevertedError({ abi: [], functionName: 'totalSupply', message: 'execution reverted' })
    expect(toAdapterError(new ContractFunctionExecutionError(reverted as BaseError, contract)).kind).not.toBe('transient')
  })
})

describe('runAdapter: missing dependency', () => {
  const adapter = {
    id: 'sdai-gnosis', sources: ['x'], dependsOn: ['sky-ssr'],
    fetchOpportunities: async () => { throw new Error('no rate') },
  } as unknown as ProtocolAdapter
  const base = {} as Parameters<typeof runAdapter>[1]

  it('unreachable dependency: transient', async () => {
    await expect(runAdapter(adapter, base, async () => { throw network })).rejects.toMatchObject({ kind: 'transient' })
  })
  it('broken dependency: still a failure', async () => {
    await expect(runAdapter(adapter, base, async () => { throw new Error('bug') })).rejects.toMatchObject({ kind: 'unexpected' })
  })
})
