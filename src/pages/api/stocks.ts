import type { NextApiRequest, NextApiResponse } from 'next'
import { featureOff } from '@/lib/server/features'
import { isForceRequest, rateLimited } from '@/lib/server/rateLimit'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import { getStockList } from '@/lib/server/stockList'
import { getStockPrices } from '@/lib/server/stockPrices'
import { BadRequestError, parseArray, parseSolanaAddress } from '@/lib/server/validate'
import { isHeld, type Stock, type StockRow, type StocksResponse } from '@/lib/stocks'

const MAX_ACCOUNTS = 20

/** The answer of this route. Exported for `yarn e2e:record`. */
export async function readStocks(accounts: SolanaAddress[], force: boolean): Promise<StocksResponse> {
  const answer: StocksResponse = { stocks: [], failures: { list: false, wallets: [], prices: [] }, fetchedAt: Date.now() }
  if (!accounts.length) return answer

  let list: Stock[]
  try {
    list = await getStockList()
  } catch (error) {
    console.error('stock list failed:', (error as Error).message.slice(0, 200))
    answer.failures.list = true
    return answer
  }
  const tokens = new Map(list.flatMap(({ versions, ...stock }) => versions.map(v => [v.address, { ...stock, ...v }] as const)))
  const mints = [...tokens.keys()]

  const amounts = new Map<SolanaAddress, number>()
  await Promise.all(accounts.map(async account => {
    try {
      // The read and cache of /api/solana/balances (ADR 0016).
      const wallet = await getSolanaWalletBalances(account, mints, { force })
      answer.fetchedAt = Math.min(answer.fetchedAt, wallet.fetchedAt)
      for (const [mint, { uiAmount }] of wallet.balances) {
        if (uiAmount > 0) amounts.set(mint as SolanaAddress, (amounts.get(mint as SolanaAddress) ?? 0) + uiAmount)
      }
    } catch (error) {
      answer.failures.wallets.push(account)
      console.error('stocks: wallet read failed:', (error as Error).message)
    }
  }))

  const held = [...amounts.keys()].map(mint => tokens.get(mint)!)
  const { prices } = await getStockPrices(held, { force })
  answer.stocks = held
    .map((token): StockRow => {
      const amount = amounts.get(token.address)!
      const price = prices.get(token.address)!
      return { ...token, ...price, amount, value: price.price === null ? null : amount * price.price }
    })
    .filter(isHeld)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol))
  answer.failures.prices = answer.stocks.filter(s => s.price === null).map(s => s.symbol)
  return answer
}

/**
 * POST { accounts: SolanaAddress[] } → the tokenized stocks of these wallets, one row per token, with prices in USD
 * (ADR 0017). Fixed reads of fixed sources: not a proxy.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'stocks')) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const accounts = parseArray(req.body?.accounts, 'accounts', MAX_ACCOUNTS).map(a => parseSolanaAddress(a, 'account'))
    // Weighted by the number of accounts (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'stocks', Math.max(1, accounts.length))) return
    // A wallet sent twice is counted once.
    return res.status(200).json(await readStocks([...new Set(accounts)], isForceRequest(req)))
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('stocks error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
