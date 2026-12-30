import type { NextApiRequest, NextApiResponse } from 'next'
import { formatUnits } from 'viem'
import { readEvmStockHoldings } from '@/lib/server/evmStockBalances'
import { featureOff } from '@/lib/server/features'
import { isForceRequest, rateLimited } from '@/lib/server/rateLimit'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import { getStockLists } from '@/lib/server/stockList'
import { getBackedStockPrices, getCoinbaseStockPrices, getStockPrices } from '@/lib/server/stockPrices'
import { BadRequestError, parseArray, parseWalletAddress } from '@/lib/server/validate'
import { isSolanaAddress } from '@/lib/solana'
import {
  isHeld, valueHolding, type EvmStockVersion, type Holding, type Quote, type Stock, type StockIssuer,
  type StockRow, type StocksResponse, type StockVersion, type XStockVersion,
} from '@/lib/stocks'
import { isEvmAddress } from '@/lib/walletAddress'

/** Of each kind: EVM and Solana. */
const MAX_ACCOUNTS = 20

type Token<V extends StockVersion> = Omit<Stock, 'versions'> & V

function toRow(token: Token<StockVersion>, holding: Holding & { holders: WalletAddress[] }, quote: Quote): StockRow {
  const { price, value } = valueHolding(holding, quote)
  const { shares: amount, holders } = holding
  return { ...token, priceSource: quote.priceSource, change24h: quote.change24h, price, amount, value, holders }
}

/** The xStocks of these Solana wallets. A wallet that can't be read is added to `failures`. */
async function readXStocks(accounts: SolanaAddress[], list: Token<XStockVersion>[], force: boolean, answer: StocksResponse) {
  if (!accounts.length || !list.length) return []
  const tokens = new Map(list.map(token => [token.address, token]))
  const mints = [...tokens.keys()]

  type Sum = { balance: bigint; decimals: number; uiAmount: number; holders: Set<SolanaAddress> }
  const balances = new Map<SolanaAddress, Sum>()
  await Promise.all(accounts.map(async account => {
    try {
      // The read and cache of /api/solana/balances (ADR 0016).
      const wallet = await getSolanaWalletBalances(account, mints, { force })
      answer.fetchedAt = Math.min(answer.fetchedAt, wallet.fetchedAt)
      for (const [mint, { balance, decimals, uiAmount }] of wallet.balances) {
        if (!(uiAmount > 0)) continue
        const { balance: before, uiAmount: uiBefore, holders } = balances.get(mint as SolanaAddress)
          ?? { balance: BigInt(0), uiAmount: 0, holders: new Set<SolanaAddress>() }
        balances.set(mint as SolanaAddress,
          { balance: before + balance, decimals, uiAmount: uiBefore + uiAmount, holders: holders.add(account) })
      }
    } catch (error) {
      answer.failures.wallets.push({ address: account, chainId: 'solana' })
      console.error('stocks: wallet read failed:', (error as Error).message)
    }
  }))

  const held = [...balances.keys()].map(mint => tokens.get(mint)!)
  const { prices } = await getStockPrices(held, { force })
  return held.map(token => {
    const { balance, decimals, uiAmount, holders } = balances.get(token.address)!
    // `shares` is the RPC's `uiAmount`: the multiplier is in it (ADR 0017).
    const holding = {
      tokens: Number(formatUnits(balance, decimals)), shares: uiAmount,
      holders: accounts.filter(account => holders.has(account)), // the order asked, not the order the reads ended
    }
    return toRow(token, holding, { ...prices.get(token.address)!, per: 'share' })
  })
}

/** Coinbase's stocks (ADR 0019) and Backed's bTokens (issue #116) of these EVM wallets: one read per chain. */
async function readEvmStocks(accounts: EvmAddressInternal[], list: Token<EvmStockVersion>[], force: boolean, answer: StocksResponse) {
  if (!accounts.length) return []
  const chains = await Promise.all([...new Set(list.map(token => token.chainId))].map(async chainId => {
    const tokens = list.filter(token => token.chainId === chainId)
    return { chainId, tokens, ...await readEvmStockHoldings(chainId, accounts, tokens, { force }) }
  }))
  const held = chains.flatMap(({ chainId, tokens, holdings, failedWallets, fetchedAt }) => {
    answer.fetchedAt = Math.min(answer.fetchedAt, fetchedAt)
    answer.failures.wallets.push(...failedWallets.map(address => ({ address, chainId })))
    return tokens.filter(token => holdings.has(token.address)).map(token => ({ token, holding: holdings.get(token.address)! }))
  })

  const tokens = held.map(({ token }) => token)
  const [coinbase, backed] = await Promise.all([
    getCoinbaseStockPrices(tokens.filter(token => token.issuer === 'coinbase'), { force }),
    getBackedStockPrices(tokens.filter(token => token.issuer === 'backed'), { force }),
  ])
  return held.map(({ token, holding }) =>
    toRow(token, holding, token.issuer === 'coinbase' ? coinbase.prices.get(token.address)! : backed.get(token.quoteSymbol)!))
}

/** The answer of this route. Exported for `yarn e2e:record`. */
export async function readStocks(accounts: WalletAddress[], force: boolean): Promise<StocksResponse> {
  const answer: StocksResponse = { stocks: [], failures: { lists: [], wallets: [], prices: [] }, fetchedAt: Date.now() }
  const solana = accounts.filter(isSolanaAddress)
  const evm = accounts.filter(isEvmAddress)

  // Only the lists these wallets can hold something of. Each fails on its own.
  const issuers: StockIssuer[] = [
    ...(solana.length ? ['xstocks' as const] : []),
    ...(evm.length ? ['coinbase' as const, 'backed' as const] : []),
  ]
  const { stocks, failed } = await getStockLists(issuers)
  answer.failures.lists.push(...failed)
  const tokens: Token<StockVersion>[] = stocks
    .flatMap(({ versions, ...stock }) => versions.map(version => ({ ...stock, ...version })))

  const rows = await Promise.all([
    readXStocks(solana, tokens.filter(token => token.issuer === 'xstocks'), force, answer),
    readEvmStocks(evm, tokens.filter(token => token.issuer !== 'xstocks'), force, answer),
  ])
  answer.stocks = rows.flat()
    .filter(isHeld)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.symbol.localeCompare(b.symbol))
  answer.failures.prices = answer.stocks.filter(s => s.price === null).map(s => s.symbol)
  return answer
}

/**
 * POST { accounts: WalletAddress[] } (at most 20 EVM and 20 Solana) → the tokenized stocks of these wallets, one row
 * per token, with prices in USD (ADR 0017, 0019). Fixed reads of fixed sources: not a proxy.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (featureOff(res, 'stocks')) return
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const accounts = parseArray(req.body?.accounts, 'accounts', 2 * MAX_ACCOUNTS).map(a => parseWalletAddress(a, 'account'))
    if (accounts.filter(isEvmAddress).length > MAX_ACCOUNTS || accounts.filter(isSolanaAddress).length > MAX_ACCOUNTS) {
      throw new BadRequestError('Invalid accounts')
    }
    // Weighted by the number of accounts (validated first: invalid requests cost nothing).
    if (await rateLimited(req, res, 'stocks', Math.max(1, accounts.length))) return
    // A wallet sent twice is counted once. Only EVM addresses ignore case.
    const unique = new Map(accounts.map(a => [isEvmAddress(a) ? a.toLowerCase() : a, a]))
    return res.status(200).json(await readStocks([...unique.values()], isForceRequest(req)))
  } catch (error) {
    if (error instanceof BadRequestError) {
      return res.status(400).json({ error: error.message })
    }
    console.error('stocks error', (error as Error).name)
    return res.status(500).json({ error: 'Internal error' })
  }
}
