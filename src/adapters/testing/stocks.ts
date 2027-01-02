/**
 * Live checks of the tokenized stock sources (ADR 0017, 0019, Backed bTokens), as rows of the adapter report, so protocol-watch reports
 * a breakage. Read-only.
 */
import { erc20Abi, erc4626Abi, formatUnits, parseAbi, parseUnits } from 'viem'
import { base } from 'viem/chains'
import mallowConfig from '@/mallow.config'
import { solanaAddress } from '@/lib/solana'
import type { BackedStockVersion, CoinbaseStockVersion } from '@/lib/stocks'
import { BACKED_STOCKS } from '@/lib/server/backedStocks'
import {
  COINGECKO_STOCKS_URL, coinGeckoListing, fetchCoinGeckoStocks, isListingOf, POPULAR_TICKERS,
} from '@/lib/server/coingeckoStocks'
import { readEvmStockHoldings } from '@/lib/server/evmStockBalances'
import { getSolanaWalletBalances } from '@/lib/server/solanaBalancesCache'
import { COINBASE_STOCK_LIST_URL, fetchCoinbaseStockList, fetchStockList, STOCK_LIST_URL } from '@/lib/server/stockList'
import {
  DEFILLAMA_COINS_URL, defiLlamaPrice, DEXSCREENER_TOKENS_URL, dexScreenerPrice, fetchDefiLlamaChanges,
  fetchDefiLlamaPrices, fetchDexScreenerPairs, fetchIssuerPrice, fetchJupiterPrices, JUPITER_PRICE_URL, jupiterPrice,
} from '@/lib/server/stockPrices'
import {
  DEXSCREENER_POOLS_URL, dexScreenerVolume, fetchDexScreenerPools, fetchJupiterTokens, JUPITER_TOKENS_URL, jupiterVolume,
} from '@/lib/server/stockVolumes'
import { getServerClient } from '../context/server'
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

// Coinbase's stocks on Base. Addresses from its list: https://api.coinbase.com/v1/tokenized-stocks
const AAPLC = '0xb200000000000000000000C2e324d24d7eEcd1fb'
/** Multiplier 8 since a split: tells a price per token from a price per share. */
const SNDKC = '0xb200000000000000000000397293Cb8cda9a10c5'
/**
 * A public Aerodrome AAPLc/USDC pool, no person's wallet.
 * https://api.dexscreener.com/tokens/v1/base/0xb200000000000000000000C2e324d24d7eEcd1fb
 */
const AAPLC_POOL = '0xF5FCB9CDAFcE67d50AfEf298F88E709d2B946BA6'
const stockAbi = parseAbi([
  'function uiMultiplier() view returns (uint256)',
  'function balanceOfUI(address) view returns (uint256)', // ERC-8056
])

async function coinbaseTokens() {
  const list = await fetchCoinbaseStockList()
  return list.flatMap(s => s.versions) as CoinbaseStockVersion[]
}

const coinbaseChecks: StockCheck[] = [
  {
    id: 'stock-list-coinbase',
    files: 'src/lib/server/stockList.ts',
    sources: [COINBASE_STOCK_LIST_URL],
    async run() {
      const versions = await coinbaseTokens()
      const failures = [['AAPLc', AAPLC], ['SNDKc', SNDKC]]
        .filter(([symbol, address]) => !versions.some(v => v.symbol === symbol && v.address === address))
        .map(([symbol, address]) => `${symbol} is not listed with the address ${address}`)
      // Explore lists the minted ones: none of these two, or every token, would say the field changed.
      failures.push(...['AAPLc', 'SNDKc']
        .filter(symbol => !versions.some(v => v.symbol === symbol && v.minted))
        .map(symbol => `${symbol} has no first_mint_date: Explore would not list it`))
      const noLogo = versions.filter(v => !v.logo).length
      const minted = versions.filter(v => v.minted).length
      return {
        count: versions.length,
        failures,
        warnings: [
          `${noLogo} of ${versions.length} Coinbase stocks have no logo`,
          `${minted} of ${versions.length} Coinbase stocks were minted (Explore lists these)`,
        ],
      }
    },
  },
  {
    // DefiLlama's price must be per token: the share's quote × the multiplier.
    id: 'stock-price-coinbase',
    files: 'src/lib/server/stockPrices.ts',
    sources: [`${DEFILLAMA_COINS_URL}/prices/current`, `${DEFILLAMA_COINS_URL}/percentage`, `${DEXSCREENER_TOKENS_URL}/base`],
    async run() {
      const tokens = [['SNDKc', SNDKC], ['AAPLc', AAPLC]] as const
      const ids = tokens.map(([, address]) => `base:${address}`)
      const [prices, changes, pairs] = await Promise.all([
        fetchDefiLlamaPrices(ids),
        fetchDefiLlamaChanges(ids),
        fetchDexScreenerPairs('base', tokens.map(([, address]) => address)),
      ])
      const failures: string[] = []
      const warnings: string[] = []
      let count = 0
      for (const [symbol, address] of tokens) {
        const id = `base:${address}`.toLowerCase()
        const price = defiLlamaPrice(prices.get(id), 8)
        if (price === null) {
          failures.push(`${symbol}: no usable DefiLlama price (${JSON.stringify(prices.get(id))})`)
          continue
        }
        count++
        if (typeof changes.get(id) !== 'number') failures.push(`${symbol}: no DefiLlama 24h change`)
        const pool = dexScreenerPrice(pairs, address)?.price
        if (!pool) warnings.push(`${symbol}: no DexScreener pool with enough liquidity`)
        else if (Math.abs(price / pool - 1) > MAX_PRICE_GAP) failures.push(`${symbol}: DefiLlama ${price} vs DexScreener ${pool} per token`)
      }
      const multiplier = await getServerClient(mallowConfig.stockIssuers.coinbase.chainId)
        .readContract({ address: SNDKC, abi: stockAbi, functionName: 'uiMultiplier' })
      const quote = await fetchIssuerPrice('SNDKx')
      const price = defiLlamaPrice(prices.get(`base:${SNDKC}`.toLowerCase()), 8)
      if (quote === null) warnings.push('SNDKx: no issuer quote to compare with (or a split is close)')
      else if (price !== null) {
        const perToken = quote * Number(formatUnits(multiplier, 18))
        if (Math.abs(price / perToken - 1) > MAX_PRICE_GAP) {
          failures.push(`SNDKc: DefiLlama ${price} per token vs share ${quote} × multiplier = ${perToken}`)
        }
      }
      return { count, failures, warnings }
    },
  },
  {
    // Explore's 24h volume (issue #173): every pool of the token, not the one `/tokens/v1` gives.
    id: 'stock-volume-coinbase',
    files: 'src/lib/server/stockVolumes.ts',
    sources: [`${DEXSCREENER_POOLS_URL}/base/{address}`],
    async run() {
      const pools = await fetchDexScreenerPools('base', AAPLC)
      const failures = dexScreenerVolume(pools, AAPLC) === null ? ['AAPLc: no 24h volume in any pool'] : []
      if (pools.length < 2) failures.push(`AAPLc: ${pools.length} pool listed, 23 on 2027-01-02`)
      return { count: pools.length, failures, warnings: [] }
    },
  },
  {
    // The app's own read of a wallet (every listed token), and shares as the token's own balanceOfUI says.
    id: 'stock-amount-base',
    files: 'src/lib/server/evmStockBalances.ts',
    sources: ['Base RPC balanceOf, uiMultiplier, balanceOfUI'],
    async run() {
      const tokens = await coinbaseTokens()
      const { chainId } = mallowConfig.stockIssuers.coinbase
      const { holdings, failedWallets } = await readEvmStockHoldings(chainId, [AAPLC_POOL], tokens, { force: true })
      if (failedWallets.length) {
        return { count: 0, failures: [`could not read all ${tokens.length} tokens`], warnings: [], inconclusive: true }
      }
      const held = holdings.get(AAPLC)
      if (!held) return { count: 0, failures: ['the test pool holds no AAPLc'], warnings: [], inconclusive: true }
      let raw: bigint, multiplier: bigint, ui: bigint
      try {
        const client = getServerClient(chainId);
        // One eth_call, so one block: a swap in the pool can't come in between.
        [raw, multiplier, ui] = await client.multicall({
          allowFailure: false,
          contracts: [
            { address: AAPLC, abi: erc20Abi, functionName: 'balanceOf', args: [AAPLC_POOL] },
            { address: AAPLC, abi: stockAbi, functionName: 'uiMultiplier' },
            { address: AAPLC, abi: stockAbi, functionName: 'balanceOfUI', args: [AAPLC_POOL] },
          ],
        })
      } catch (error) {
        return { count: 0, failures: [(error as Error).message.slice(0, 200)], warnings: [], inconclusive: true }
      }
      const shares = raw * multiplier / parseUnits('1', 18)
      return { count: 1, failures: shares === ui ? [] : [`balanceOf × uiMultiplier = ${shares}, balanceOfUI ${ui}`], warnings: [] }
    },
  },
]

const backedVersions = BACKED_STOCKS.flatMap(s => s.versions) as BackedStockVersion[]
// Base contracts, no person's wallet. The wbCOIN vault holds the bCOIN it wraps:
// https://api.xstocks.fi/api/v2/public/assets/bCOIN. An Aerodrome wbCOIN/USDC pool:
// https://api.dexscreener.com/token-pairs/v1/base/0xdec933e2392ad908263e70a386fbf34e703ffe8f
const BCOIN = '0xbbcb0356bb9e6b3faa5cbf9e5f36185d53403ac9'
const WBCOIN = '0xdec933e2392ad908263e70a386fbf34e703ffe8f'
const WBCOIN_POOL = '0x3B2f708Ca85Ab9aE1529253EaAe0ea33A75B6577'
/** The issuer quotes a bToken and its xStock from the same share. */
const MAX_QUOTE_GAP = 0.02

const backedChecks: StockCheck[] = [
  {
    // The fixed list against the issuer's own: a moved, added or withdrawn address.
    id: 'stock-list-backed',
    files: 'src/lib/server/backedStocks.ts',
    sources: [`${api}/assets/{symbol}`],
    async run() {
      const failures: string[] = []
      for (const symbol of [...new Set(backedVersions.map(v => v.quoteSymbol))]) {
        const asset = await fetchJson<{ deployments?: { chainId?: number | null; address?: string; wrapperAddress?: string }[] }>(
          `${api}/assets/${symbol}`)
        const theirs = (asset.deployments ?? []).filter(d => d.chainId).flatMap(d => [
          `${d.chainId}:${d.address}`, ...(d.wrapperAddress ? [`${d.chainId}:${d.wrapperAddress}`] : []),
        ]).map(key => key.toLowerCase())
        const ours = backedVersions.filter(v => v.quoteSymbol === symbol).map(v => `${v.chainId}:${v.address}`)
        failures.push(
          ...ours.filter(key => !theirs.includes(key)).map(key => `${symbol}: the issuer no longer lists ${key}`),
          ...theirs.filter(key => !ours.includes(key)).map(key => `${symbol}: the issuer lists ${key}, mallow doesn't`))
      }
      // ADR 0026: a bToken's splits are the ones announced for the xStock with the same ISIN.
      const xStocks = await fetchStockList()
      failures.push(...BACKED_STOCKS.flatMap(({ isin, versions }) => {
        const { replacedBy } = versions[0] as BackedStockVersion
        const found = xStocks.find(s => s.isin === isin)?.versions.some(v => v.symbol === replacedBy)
        return !replacedBy || found ? [] : [`${replacedBy} is not in the xStocks list under the ISIN ${isin}`]
      }))
      return { count: backedVersions.length, failures, warnings: [] }
    },
  },
  {
    // bMSFT's multiplier is over 1: its quote must still be the share's, as MSFTx's.
    id: 'stock-price-backed',
    files: 'src/lib/server/stockPrices.ts',
    sources: [`${api}/assets/{symbol}/price-data`],
    async run() {
      const failures: string[] = []
      const warnings: string[] = []
      let count = 0
      for (const [bToken, xStock] of [['bCOIN', 'COINx'], ['bMSFT', 'MSFTx']]) {
        const [price, share] = await Promise.all([fetchIssuerPrice(bToken, xStock), fetchIssuerPrice(xStock)])
        if (price === null || share === null) {
          warnings.push(`${bToken}: no quote to compare (or a split is close)`)
          continue
        }
        count++
        if (Math.abs(price / share - 1) > MAX_QUOTE_GAP) failures.push(`${bToken}: quote ${price} vs ${xStock} ${share}`)
      }
      // bCSPX has no xStock: its own symbol names its corporate actions (a rejected one throws), with no quote to compare.
      if (await fetchIssuerPrice('bCSPX') === null) warnings.push('bCSPX: no quote (or a split is close)')
      else count++
      return { count, failures, warnings }
    },
  },
  {
    // The app's own read of a wallet, a plain and a wrapped bToken.
    id: 'stock-amount-backed',
    files: 'src/lib/server/evmStockBalances.ts',
    sources: ['Base RPC balanceOf, convertToAssets, asset'],
    async run() {
      const tokens = backedVersions.filter(v => v.chainId === base.id)
      const { holdings, failedWallets } = await readEvmStockHoldings(base.id, [WBCOIN, WBCOIN_POOL], tokens, { force: true })
      if (failedWallets.length) {
        return { count: 0, failures: [`could not read all ${tokens.length} bTokens`], warnings: [], inconclusive: true }
      }
      const plain = holdings.get(BCOIN)
      const wrapped = holdings.get(WBCOIN)
      if (!plain || !wrapped) return { count: 0, failures: ['the test contracts hold no bCOIN or wbCOIN'], warnings: [], inconclusive: true }
      let asset: string
      try {
        asset = await getServerClient(base.id).readContract({ address: WBCOIN, abi: erc4626Abi, functionName: 'asset' })
      } catch (error) {
        return { count: 0, failures: [(error as Error).message.slice(0, 200)], warnings: [], inconclusive: true }
      }
      const failures = asset.toLowerCase() === BCOIN ? [] : [`wbCOIN wraps ${asset}, not bCOIN`]
      return { count: 2, failures, warnings: [] }
    },
  },
]

export const stockChecks: StockCheck[] = [
  ...coinbaseChecks,
  ...backedChecks,
  {
    // The backup price (ADR 0026): by ticker and name, and per share also for a token with a multiplier.
    id: 'stock-price-coingecko',
    files: 'src/lib/server/coingeckoStocks.ts',
    sources: [COINGECKO_STOCKS_URL],
    async run() {
      const [answer, list, jupiter] = await Promise.all([
        fetchCoinGeckoStocks(POPULAR_TICKERS), fetchStockList(), fetchJupiterPrices([NFLXX]),
      ])
      const failures: string[] = []
      const otherNames: string[] = []
      let count = 0
      for (const ticker of POPULAR_TICKERS) {
        const listings = answer.filter(s => s.symbol === ticker).flatMap(s => coinGeckoListing(s) ?? [])
        const ours = list.find(s => s.ticker.toLowerCase() === ticker)
        if (!ours || !listings.length) continue
        const found = listings.find(listing => isListingOf({ ticker, name: ours.name }, listing.name))
        if (!found) {
          otherNames.push(`${ticker}: "${ours.name}" / "${listings[0].name}"`)
          continue
        }
        count++
        const perShare = jupiter[NFLXX]?.usdPrice
        if (ticker === 'nflx' && typeof perShare === 'number' && Math.abs(found.price / perShare - 1) > MAX_PRICE_GAP) {
          failures.push(`NFLX: CoinGecko ${found.price} vs Jupiter ${perShare} per share`)
        }
      }
      for (const ticker of ['aapl', 'coin', 'nflx', 'tsla']) {
        if (!answer.some(s => s.symbol === ticker && coinGeckoListing(s))) failures.push(`${ticker}: no price`)
      }
      return {
        count,
        failures,
        warnings: otherNames.length ? [`no backup, the names differ (xStocks / CoinGecko): ${otherNames.join(', ')}`] : [],
      }
    },
  },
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
    // Explore's 24h volume (issue #173).
    id: 'stock-volume-jupiter',
    files: 'src/lib/server/stockVolumes.ts',
    sources: [JUPITER_TOKENS_URL],
    async run() {
      const answer = await fetchJupiterTokens([AAPLX, NFLXX])
      const failures = [['AAPLx', AAPLX], ['NFLXx', NFLXX]]
        .filter(([, mint]) => jupiterVolume(answer.find(token => token.id === mint)) === null)
        .map(([symbol]) => `${symbol}: no stats24h.buyVolume or sellVolume`)
      return { count: 2 - failures.length, failures, warnings: [] }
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
