/** Solana reads of the contract test: plain JSON-RPC, apart from the app's code. Read-only. */
import { getSolanaRpcUrls } from '@/lib/server/rpc'

/** decimals of an SPL mint (getTokenSupply), from the first RPC that answers. */
export async function readSolanaDecimals(mint: string): Promise<number> {
  let lastError = 'no RPC URL'
  for (const url of getSolanaRpcUrls()) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [mint] }),
        signal: AbortSignal.timeout(10_000),
      })
      const body = await response.json() as { result?: { value?: { decimals?: unknown } }; error?: { message?: string } }
      const decimals = body.result?.value?.decimals
      if (typeof decimals === 'number') return decimals
      lastError = body.error?.message ?? `HTTP ${response.status}`
    } catch (error) {
      lastError = (error as Error).name // the message can hold the URL, so the API key
    }
  }
  throw new Error(lastError)
}
