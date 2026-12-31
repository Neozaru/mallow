import { parseAbi, type Address } from 'viem'
import { monad } from 'viem/chains'
import type { AdapterContext, Opportunity, ProtocolAdapter } from '../types'
import { readVedaSharePrice } from '../veda'

// Addresses and sources: docs/protocols/metamask-money.md

/** MetaMask Money Account: Veda BoringVault `vmUSD`, priced in mUSD by its accountant. */
const VAULT: Address = '0x1C8a336051D2024E318A229d01F9F6CF96efD316'
const ACCOUNTANT: Address = '0x98A45D90E81849a5743241d3ff765F9Fd788206a'

/** Window of the share price growth the APY is computed from. */
const APY_WINDOW_SECONDS = 7 * 86_400

const vaultAbi = parseAbi(['function decimals() view returns (uint8)'])

async function fetchVault(ctx: AdapterContext): Promise<Opportunity> {
  const client = ctx.getClient(monad.id)
  // The price a week back needs an RPC that keeps that much state (see mallow.config).
  const [decimals, { sharePrice, apy }] = await Promise.all([
    client.readContract({ address: VAULT, abi: vaultAbi, functionName: 'decimals' }),
    readVedaSharePrice(client, ACCOUNTANT, APY_WINDOW_SECONDS),
  ])

  return {
    id: `metamask-money-${monad.id}`,
    symbol: 'mUSD',
    platform: 'metamask',
    poolName: 'mUSD Vault (7d APY)',
    chainId: monad.id,
    type: 'onchain',
    apy,
    rateToPrincipal: sharePrice, // mUSD per 1 vmUSD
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
