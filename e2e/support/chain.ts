import { createPublicClient, erc20Abi, fallback, formatUnits, http, parseAbi, type Address } from 'viem'
import { getRpcUrls } from '@/lib/server/rpc'
import type { Holding } from './wallets'

const vaultAbi = parseAbi([
  'function convertToAssets(uint256) view returns (uint256)',
  'function asset() view returns (address)',
  'function getPricePerFullShare() view returns (uint256)',
  'function want() view returns (address)',
])

const clientOf = (chainId: number) => createPublicClient({
  transport: fallback(getRpcUrls(chainId).map(url => http(url, { timeout: 10_000, retryCount: 1 }))),
})

const decimalsOf = (chainId: number, address: Address) =>
  clientOf(chainId).readContract({ address, abi: erc20Abi, functionName: 'decimals' })

/** Amount of underlying a wallet holds, read on chain without any of the app's own conversion code. */
export async function readHolding(account: Address, { chainId, token, read, rateFrom }: Holding): Promise<number> {
  const client = clientOf(chainId)
  const balance = await client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account] })
  if (read === 'balance') {
    return Number(formatUnits(balance, await decimalsOf(chainId, token)))
  }
  if (read === 'beefy') {
    const [rate, want] = await Promise.all([
      client.readContract({ address: token, abi: vaultAbi, functionName: 'getPricePerFullShare' }),
      client.readContract({ address: token, abi: vaultAbi, functionName: 'want' }),
    ])
    return Number(formatUnits(balance * rate / BigInt(1e18), await decimalsOf(chainId, want)))
  }
  const vault = rateFrom ?? { chainId, token }
  const vaultClient = clientOf(vault.chainId)
  const [assets, asset] = await Promise.all([
    vaultClient.readContract({ address: vault.token, abi: vaultAbi, functionName: 'convertToAssets', args: [balance] }),
    vaultClient.readContract({ address: vault.token, abi: vaultAbi, functionName: 'asset' }),
  ])
  return Number(formatUnits(assets, await decimalsOf(vault.chainId, asset)))
}
