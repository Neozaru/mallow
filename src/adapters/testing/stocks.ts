/**
 * Live checks of the tokenized stock sources (ADR 0017), as rows of the adapter report, so protocol-watch reports a
 * breakage. Read-only.
 */
import mallowConfig from '@/mallow.config'
import { solanaAddress } from '@/lib/solana'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import { fetchStockList, STOCK_LIST_URL } from '@/lib/server/stockList'
import { fetchIssuerPrice, fetchJupiterPrices, JUPITER_PRICE_URL, jupiterPrice } from '@/lib/server/stockPrices'
import { fetchJson } from '../fetchJson'

const AAPLX = solanaAddress('XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp')
/** Multiplier 10 since a split: tells a price per share from a price per raw token. */
const NFLXX = solanaAddress('XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL')
/**
 * A public Raydium pool that holds NFLXx, no person's wallet.
 * https://api.dexscreener.com/tokens/v1/solana/XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL
 */
const NFLXX_POOL = solanaAddress('7RQXW5KEBgHCcy1eSNs1Kh7BWaEL46q8jb9t18S151bL')
/** Between Jupiter and the issuer. Far under the ×10 of a price per raw token, far over a weekend's drift. */
const MAX_PRICE_GAP = 0.25

type Outcome = { count: number; failures: string[]; warnings: string[]; inconclusive?: boolean }
export type StockCheck = { id: string; files: string; sources: string[]; run: () => Promise<Outcome> }

const api = mallowConfig.stockIssuers.xstocks.apiUrl

export const stockChecks: StockCheck[] = [
  {
    id: 'stock-list',
    files: 'src/lib/server/stockList.ts',
    sources: [STOCK_LIST_URL],
    async run() {
      const list = await fetchStockList()
      const versions = list.flatMap(s => s.versions)
      const failures = [['AAPLx', AAPLX], ['NFLXx', NFLXX]]
        .filter(([symbol, address]) => !versions.some(v => v.symbol === symbol && v.address === address))
        .map(([symbol, address]) => `${symbol} is not listed with the mint ${address}`)
      const noLogo = versions.filter(v => !v.logo).length
      return { count: versions.length, failures, warnings: [`${noLogo} of ${versions.length} xStocks have no logo`] }
    },
  },
  {
    id: 'stock-price-jupiter',
    files: 'src/lib/server/stockPrices.ts',
    sources: [JUPITER_PRICE_URL, `${api}/assets/{symbol}/price-data`],
    async run() {
      const answer = await fetchJupiterPrices([AAPLX, NFLXX])
      const failures: string[] = []
      const warnings: string[] = []
      let count = 0
      for (const [symbol, mint] of [['AAPLx', AAPLX], ['NFLXx', NFLXX]]) {
        const entry = answer[mint]
        if (typeof entry?.usdPrice !== 'number') {
          failures.push(`${symbol}: no usdPrice`)
          continue
        }
        count++
        if (!jupiterPrice(entry)) warnings.push(`${symbol}: not used (liquidity ${entry.liquidity})`)
        const quote = await fetchIssuerPrice(symbol)
        if (quote !== null && Math.abs(entry.usdPrice / quote - 1) > MAX_PRICE_GAP) {
          failures.push(`${symbol}: Jupiter ${entry.usdPrice} vs issuer ${quote} per share`)
        }
      }
      return { count, failures, warnings }
    },
  },
  {
    id: 'stock-price-issuer',
    files: 'src/lib/server/stockPrices.ts',
    sources: [`${api}/assets/{symbol}/price-data`, `${api}/corporate-actions/upcoming`],
    async run() {
      const quote = await fetchIssuerPrice('AAPLx') // checks the shape of both answers
      return { count: quote === null ? 0 : 1, failures: [], warnings: quote === null ? ['AAPLx: no quote (or a split is close)'] : [] }
    },
  },
  {
    // The amount shown is the RPC's uiAmount: it must include the multiplier.
    id: 'stock-amount',
    files: 'src/lib/server/solanaBalancesCache.ts',
    sources: ['Solana RPC getTokenAccountsByOwner', `${api}/assets/NFLXx/multiplier`],
    async run() {
      const url = `${api}/assets/NFLXx/multiplier?network=Solana`
      const { currentMultiplier } = await fetchJson<{ currentMultiplier?: number }>(url)
      let held
      try {
        held = (await getSolanaWalletBalances(NFLXX_POOL, [NFLXX], { force: true })).balances.get(NFLXX)
      } catch (error) {
        return { count: 0, failures: [(error as Error).message], warnings: [], inconclusive: true }
      }
      if (!held || held.balance === BigInt(0)) {
        return { count: 0, failures: ['the test pool holds no NFLXx'], warnings: [], inconclusive: true }
      }
      const ratio = held.uiAmount / (Number(held.balance) / 10 ** held.decimals)
      const ok = typeof currentMultiplier === 'number' && Math.abs(ratio / currentMultiplier - 1) < 0.001
      return { count: 1, failures: ok ? [] : [`uiAmount / raw amount = ${ratio}, issuer multiplier ${currentMultiplier}`], warnings: [] }
    },
  },
]
