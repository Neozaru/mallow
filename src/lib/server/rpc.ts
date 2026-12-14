/**
 * Server-only RPC URLs. NEVER import this from a component or a hook: the URL contains the
 * Alchemy API key. Used by src/adapters/context/server.ts, src/pages/api/* and ethers (aave-v3).
 *
 * ALCHEMY_API_KEY is read with process.env (not next-runtime-env, not NEXT_PUBLIC_*), so it is
 * never injected in the HTML nor bundled for the browser.
 */
import mallowConfig from '@/mallow.config'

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

/** RPC URL to use: the dedicated one, else the chain's default public RPC (from viem). */
export function getRpcUrl(chainId: number): string {
  const url = getDedicatedRpcUrl(chainId)
  if (url) {
    return url
  }
  const chain = mallowConfig.enabledChains.find(c => c.id === chainId)
  const publicUrl = chain?.rpcUrls.default.http[0]
  if (!publicUrl) {
    throw new Error(`No RPC URL for chain ${chainId}`)
  }
  return publicUrl
}
