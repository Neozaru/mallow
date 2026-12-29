/** Server-only, read-only Solana JSON-RPC (ADR 0016). NEVER import this from a component or a hook. */
import { getSolanaRpcUrls } from './rpc'

const TIMEOUT_MS = 10_000

/**
 * One call, from the first RPC that answers. A fixed set of read methods: not a generic RPC.
 * The error never holds the URL, whose path is the Alchemy API key.
 */
export async function solanaRpc<T>(method: 'getTokenAccountsByOwner', params: unknown[]): Promise<T> {
  let lastError = 'no RPC URL'
  for (const url of getSolanaRpcUrls()) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const body = await response.json() as { result?: T; error?: { code?: number } }
      if (response.ok && body.result !== undefined) return body.result
      lastError = `HTTP ${response.status}${body.error?.code === undefined ? '' : `, code ${body.error.code}`}`
    } catch (error) {
      lastError = (error as Error).name
    }
  }
  throw new Error(`Solana ${method}: ${lastError}`)
}
