import { getSolanaRpcUrls } from '@/lib/server/rpc'

type TokenAccounts = { value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number } } } } } }[] }

/**
 * Amount of a token a Solana wallet holds, by plain JSON-RPC, apart from the app's code: asked by mint, where the app
 * asks by token program.
 */
export async function readSolanaHolding(owner: string, mint: string): Promise<number> {
  let lastError = 'no RPC URL'
  for (const url of getSolanaRpcUrls()) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { mint }, { encoding: 'jsonParsed' }] }),
        signal: AbortSignal.timeout(10_000),
      })
      const body = await response.json() as { result?: TokenAccounts }
      if (body.result) return body.result.value.reduce((sum, item) => sum + item.account.data.parsed.info.tokenAmount.uiAmount, 0)
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = (error as Error).name // the message can hold the URL, so the API key
    }
  }
  throw new Error(lastError)
}
