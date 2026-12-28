/**
 * Server-only RPC URLs. NEVER import this from a component or a hook: the URL contains the
 * Alchemy API key. Used by src/adapters/context/server.ts, src/pages/api/* and ethers (aave-v3).
 *
 * ALCHEMY_API_KEY is read with process.env (not next-runtime-env, not NEXT_PUBLIC_*), so it is
 * never injected in the HTML nor bundled for the browser.
 */
import mallowConfig from '@/mallow.config'
import { backupPublicRpcs } from './publicRpcs'

/** Dedicated RPC URL of a chain (config override, else Alchemy), undefined if there is none. */
export function getDedicatedRpcUrl(chainId: number): string | undefined {
  const chainConfig = mallowConfig.chains[chainId]
  if (chainConfig?.rpcUrl) {
    return chainConfig.rpcUrl
  }
  const apiKey = process.env.ALCHEMY_API_KEY
  if (apiKey && chainConfig?.alchemySubdomain) {
    return `https://${chainConfig.alchemySubdomain}.g.alchemy.com/v2/${apiKey}`
  }
  return undefined
}

/**
 * Solana JSON-RPC URLs to try in order (ADR 0016). Unlike EVM chains, the public one stays as a second choice: the
 * Alchemy app may not have Solana switched on.
 */
export function getSolanaRpcUrls(): string[] {
  const apiKey = process.env.ALCHEMY_API_KEY
  return [...(apiKey ? [`https://solana-mainnet.g.alchemy.com/v2/${apiKey}`] : []), 'https://api.mainnet.solana.com']
}

/** RPC URLs to try in order: the dedicated one alone, else public ones (viem's default first). */
export function getRpcUrls(chainId: number): string[] {
  const url = getDedicatedRpcUrl(chainId)
  if (url) {
    return [url]
  }
  const chain = mallowConfig.enabledChains.find(c => c.id === chainId)
  const urls = [...(chain?.rpcUrls.default.http.slice(0, 1) ?? []), ...(backupPublicRpcs[chainId] ?? [])]
  if (urls.length === 0) {
    throw new Error(`No RPC URL for chain ${chainId}`)
  }
  return urls
}
