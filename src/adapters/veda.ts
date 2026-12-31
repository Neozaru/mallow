import { formatUnits, parseAbi, type Address, type PublicClient } from 'viem'
import { assertShape } from './errors'

/** Blocks used to measure the current block time, to locate the start of the window. */
const BLOCK_TIME_SAMPLE = BigInt(100_000)
const SECONDS_PER_YEAR = 31_536_000

const accountantAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function getRate() view returns (uint256)',
])

/**
 * Share price of a Veda BoringVault, from its accountant: base asset per 1 whole share, and the APY of its growth
 * over the window, compounded yearly. Reads past state: the RPC must keep `windowSeconds` of it.
 */
export async function readVedaSharePrice(client: PublicClient, accountant: Address, windowSeconds: number): Promise<{ sharePrice: number; apy: number }> {
  const head = await client.getBlock()
  const sample = await client.getBlock({ blockNumber: head.number - BLOCK_TIME_SAMPLE })
  const blockTime = Number(head.timestamp - sample.timestamp) / Number(BLOCK_TIME_SAMPLE)
  assertShape(blockTime > 0, `block time ${blockTime} is not positive`, `${client.chain?.name} blocks`)
  const start = await client.getBlock({ blockNumber: head.number - BigInt(Math.round(windowSeconds / blockTime)) })

  const [rateDecimals, rate, startRate] = await Promise.all([
    client.readContract({ address: accountant, abi: accountantAbi, functionName: 'decimals' }),
    client.readContract({ address: accountant, abi: accountantAbi, functionName: 'getRate', blockNumber: head.number }),
    client.readContract({ address: accountant, abi: accountantAbi, functionName: 'getRate', blockNumber: start.number }),
  ])
  const elapsed = Number(head.timestamp - start.timestamp)
  assertShape(rate > BigInt(0) && startRate > BigInt(0) && elapsed > 0, `unusable share price ${startRate} → ${rate} over ${elapsed}s`, accountant)

  return {
    sharePrice: Number(formatUnits(rate, rateDecimals)),
    apy: Math.pow(Number(rate) / Number(startRate), SECONDS_PER_YEAR / elapsed) - 1,
  }
}
