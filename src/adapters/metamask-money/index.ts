import { formatUnits, parseAbi, type Address } from 'viem'
import { monad } from 'viem/chains'
import { assertShape } from '../errors'
import type { AdapterContext, Opportunity, ProtocolAdapter } from '../types'

// Addresses and sources: docs/protocols/metamask-money.md

/** MetaMask Money Account: Veda BoringVault `vmUSD`, priced in mUSD by its accountant. */
const VAULT: Address = '0x1C8a336051D2024E318A229d01F9F6CF96efD316'
const ACCOUNTANT: Address = '0x98A45D90E81849a5743241d3ff765F9Fd788206a'

/** Window of the share price growth the APY is computed from. */
const APY_WINDOW_SECONDS = 7 * 86_400
/** Blocks used to measure the current block time, to locate the start of the window. */
const BLOCK_TIME_SAMPLE = BigInt(100_000)
const SECONDS_PER_YEAR = 31_536_000

const vaultAbi = parseAbi(['function decimals() view returns (uint8)'])
const accountantAbi = parseAbi([
  'function decimals() view returns (uint8)',
  'function getRate() view returns (uint256)',
])

async function fetchVault(ctx: AdapterContext): Promise<Opportunity> {
  const client = ctx.getClient(monad.id)
  const head = await client.getBlock()
  const sample = await client.getBlock({ blockNumber: head.number - BLOCK_TIME_SAMPLE })
  const blockTime = Number(head.timestamp - sample.timestamp) / Number(BLOCK_TIME_SAMPLE)
  assertShape(blockTime > 0, `block time ${blockTime} is not positive`, 'monad blocks')
  const start = await client.getBlock({ blockNumber: head.number - BigInt(Math.round(APY_WINDOW_SECONDS / blockTime)) })

  // The read at `start.number` needs an RPC that keeps a week of state (see mallow.config).
  const [decimals, rateDecimals, rate, startRate] = await Promise.all([
    client.readContract({ address: VAULT, abi: vaultAbi, functionName: 'decimals' }),
    client.readContract({ address: ACCOUNTANT, abi: accountantAbi, functionName: 'decimals' }),
    client.readContract({ address: ACCOUNTANT, abi: accountantAbi, functionName: 'getRate', blockNumber: head.number }),
    client.readContract({ address: ACCOUNTANT, abi: accountantAbi, functionName: 'getRate', blockNumber: start.number }),
  ])
  const elapsed = Number(head.timestamp - start.timestamp)
  assertShape(rate > BigInt(0) && startRate > BigInt(0) && elapsed > 0, `unusable share price ${startRate} → ${rate} over ${elapsed}s`, ACCOUNTANT)

  return {
    id: `metamask-money-${monad.id}`,
    symbol: 'mUSD',
    platform: 'metamask',
    poolName: 'mUSD Vault (7d APY)',
    chainId: monad.id,
    type: 'onchain',
    // Compounded from the share price growth over the window.
    apy: Math.pow(Number(rate) / Number(startRate), SECONDS_PER_YEAR / elapsed) - 1,
    rateToPrincipal: Number(formatUnits(rate, rateDecimals)), // mUSD per 1 vmUSD
    poolTokenDecimals: decimals,
    poolTokenAddress: VAULT,
    poolAddress: VAULT,
    metadata: { link: 'https://metamask.com/money' },
  }
}

/** MetaMask Money Account vault on Monad. All on-chain reads. */
export const metamaskMoneyAdapter: ProtocolAdapter = {
  id: 'metamask-money',
  protocol: 'metamask',
  sources: [`${monad.id}:${ACCOUNTANT} getRate`],
  async fetchOpportunities(ctx) {
    if (!ctx.chainIds.includes(monad.id)) {
      return { opportunities: [], partialFailures: [] }
    }
    return { opportunities: [await fetchVault(ctx)], partialFailures: [] }
  },
}
