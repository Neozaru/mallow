# ADR 0019: Coinbase tokenized stocks on Base in the Stocks tabs

- Status: **Proposed**
- Date: 2026-12-29
- Scope: issue #115. Plan only. Read-only. Extends ADR 0017 ("Other issuers and chains, later") and ADR 0018.

**In plain words**

1. Both Stocks tabs add Coinbase's stocks on Base (AAPLc...), next to the xStocks. An EVM wallet now opens the Dashboard's tab.
2. Which tokens are real comes from Coinbase's own public list (no key). A wallet is read with a few calls to Base.
3. **Prices here are per token, not per share** (the opposite of xStocks). Total = tokens × price of a token.
4. Price and 24h change: DefiLlama, else DexScreener. No key, no new dependency. A missing price is never 0.
5. Two code PRs. The [questions](#questions-for-neozaru) at the end each have a recommendation.

Samples are live answers of 2026-12-29 around 07:50 UTC (a Tuesday), trimmed: one moment's numbers. Chain reads are
`view` calls through the public RPC `https://base-rpc.publicnode.com` or `https://mainnet.base.org`, not Alchemy.

## 1. Stock list

**Source:** `GET https://api.coinbase.com/v1/tokenized-stocks`
([docs](https://docs.base.org/sdks/tokenized-stocks/overview): public, no key). 100 a page, `next_page_token` sent back
as `page_token`, absent on the last page. 6 pages, 569 tokens, 1.4 MB, 0.6 s. No rate limit is stated.

```json
{ "tokens": [{ "contract_address": "0xb200000000000000000000C2e324d24d7eEcd1fb", "symbol": "AAPLc", "name": "Apple Inc.",
    "decimals": 8, "isin": "US0378331005", "icon_url": "https://api.coinbase.com/v1/tokenized-stocks/images/AAPLc.png",
    "total_supply": 7772.79701975, "multiplier": 1.0005003893019802, "first_mint_date": "2026-08-12T12:54:19Z",
    "nav_price": 343.71490523, "nav_price_updated_at": "2026-12-28T14:44:41Z" }],
  "next_page_token": "MHhiMjAw..." }
```

- All 569 have 8 decimals and an ISIN, with no duplicate. 247 were ever minted (`first_mint_date`). 353 share their ISIN
  with an xStock (195 of the minted ones).
- **Server:** like the xStocks list: 6 h `lru-cache`, a failed refresh keeps the last list, a missing page fails. The two
  lists are read and cached **apart**, and merged by ISIN into `Stock.versions`.
- **Logos:** `icon_url`, kept only as `https` on `api.coinbase.com`, loaded by the browser with no referrer (ADR 0017).
  It answers `binary/octet-stream` and sets a Cloudflare cookie; the code PR checks that it draws. See question 5.

Rejected: a token search (never); reading the tokens from the chain (no list of them that says which are Coinbase's).

## 2. Amount

"B20" tokens ([docs](https://docs.base.org/specifications/b20/tokenized-stocks)): ERC-20 with the
[ERC-8056](https://eips.ethereum.org/EIPS/eip-8056) multiplier (18 decimals). `balanceOf` = raw tokens, which splits and
dividends never change; `balanceOfUI` = shares = `balanceOf × uiMultiplier() / 1e18` (equal to the last unit on AAPLc,
SNDKc and PFEc pools).

**Read:** one multicall of `balanceOf` over all 569 tokens per wallet, then one of `uiMultiplier()` for the held ones.
On-chain multiplier, not the list's (up to 6 h old).

| Multicall `batchSize` (bytes) | `eth_call` for 569 tokens | Time |
|---|---|---|
| 512 (`balancesCache` today) | 41 | 0.2 s |
| **8,192** (recommended) | 3 | 0.2 s |
| 40,000 | 1 | 0.3 s |

The code reuses `getChainBalances` (60 s cache, one account at a time, so a failure names the wallet), with `batchSize`
as a parameter. Not tested with Alchemy: the code PR does.

**One EVM read for the next issuer too** ([#116](https://github.com/Neozaru/mallow/issues/116), Backed bTokens). Each
listed version says its chain and how shares come from a balance, and each price says what it is per:

```ts
type StockVersion =
  | { issuer: 'xstocks'; chainId: 'solana'; address: SolanaAddress; /* symbol, logo */ }
  | { issuer: 'coinbase'; chainId: ChainId; address: Address; decimals: number; shares: 'erc8056' }
// next: shares: 'rebasing' (balanceOf is already shares), then one for a wrapped token (asks its contract)
type Holding = { tokens: number; shares: number }          // Solana: raw / 10^decimals, uiAmount
type Quote = { price: number; per: 'token' | 'share' }
value = quote.per === 'token' ? tokens * quote.price : shares * quote.price
pricePerShare = value / shares                              // what the row shows, as today
```

`value` never uses both the multiplier and a per token price, so it can't be counted twice. The bTokens behaviour is
taken from #116 and **not verified**.

## 3. Price and 24h change

| Source (no paid plan) | Price per | 24h change | Coverage of the 247 minted | Limits |
|---|---|---|---|---|
| **DefiLlama coins** | token | second call | **247** | URL of 9,000 characters (about 180 tokens); rate not stated |
| **DexScreener** | token | yes, percent | 81 have a pool, 42 one of $1,000 or more | 30 tokens a call used; limits not checked |
| Chainlink, or the list's `nav_price` | token | no | 14 feeds, 13 `nav_price` | frozen when closed |
| GeckoTerminal | token | yes | pools only | answered 429 before the 247 were done (30 a call, 2.5 s apart) |
| CoinGecko, no key | not proven | yes | not measured | **1 token a call** |

Also rejected: Jupiter (Solana only); 0x, which the Base docs name for trading prices
([needs a key](https://docs.0x.org/docs/introduction/quickstart/swap-tokens-with-0x-swap-api)); Coinbase's public price
APIs ([`/v2/prices/AAPLc-USD/spot`](https://api.coinbase.com/v2/prices/AAPLc-USD/spot) and
[`/products/AAPLc-USDC`](https://api.exchange.coinbase.com/products/AAPLc-USDC): not found); the xStock's price for the
same ISIN (another issuer's token).

### Samples, and the proof that they are per token

SNDKc had an [8-for-1 split](https://api.coinbase.com/v1/tokenized-stocks/corporate-actions) (applied 2026-11-20), so its
multiplier is 8. The share, from the
[xStocks issuer](https://api.xstocks.fi/api/v2/public/assets/SNDKx/price-data), is `{"quote":88.175}`: **× 8 = 705.40**.

| Source, for SNDKc | Says |
|---|---|
| DefiLlama | 705.21 |
| DexScreener | 705.42 |
| GeckoTerminal | 702.66 |
| Chainlink feed [`0x388b…a2eA`](https://api.coinbase.com/v1/tokenized-stocks/nav-feeds) (`latestRoundData`, 8 decimals) | 705.36 |

The Base docs say the same for Chainlink ("the stock's price times the token's multiplier"), and nothing for the others
([docs](https://docs.base.org/build-on-base/integrate-defi/integrate-tokenized-stocks)).

DefiLlama ([docs](https://api-docs.defillama.com/llms.txt)),
[`/prices/current`](https://coins.llama.fi/prices/current/base:0xb200000000000000000000C2e324d24d7eEcd1fb) and
[`/percentage?period=24h`](https://coins.llama.fi/percentage/base:0xb200000000000000000000C2e324d24d7eEcd1fb?period=24h)
(in percent):

```json
{ "coins": { "base:0xb200000000000000000000C2e324d24d7eEcd1fb":
    { "decimals": 8, "symbol": "AAPLc", "price": 344.04347713290144, "timestamp": 1798528966, "confidence": 0.99 } } }
{ "coins": { "base:0xb200000000000000000000C2e324d24d7eEcd1fb": -0.7918443110945552 } }
```

DexScreener ([docs](https://docs.dexscreener.com/api/reference)),
[`/tokens/v1/base/<addresses>`](https://api.dexscreener.com/tokens/v1/base/0xb200000000000000000000397293Cb8cda9a10c5):

```json
[{ "dexId": "aero", "pairAddress": "0x2836e062a3fe75943a7F4A552E2365b98E414E75", "baseToken": { "symbol": "SNDKc" },
   "priceUsd": "705.42", "priceChange": { "h24": 6.14 }, "liquidity": { "usd": 1393719.78 } }]
```

[GeckoTerminal](https://api.geckoterminal.com/api/v2/simple/networks/base/token_price/0xb2000000000000000000001e800a7f5189430cD0?include_24hr_price_change=true):
TSLAc `384.278`, change `-0.52`.
[CoinGecko](https://api.coingecko.com/api/v3/simple/token_price/base?contract_addresses=0xb200000000000000000000C2e324d24d7eEcd1fb&vs_currencies=usd&include_24hr_change=true):
AAPLc `{"usd":343.92,"usd_24h_change":-0.7628}`.

### What DefiLlama's two kinds of price are

- `confidence` 0.99: 30 tokens, all with a pool of $1,000 or more. AAPLc kept moving over the weekend of 26 and 27 December.
- `confidence` 0.8: 217 tokens, refreshed about every 12 minutes (seen once). **DefiLlama doesn't say where they come from.** They
  behave like a market reference: PMc (multiplier 1.5588, no usable pool) is 289.47, and the
  [share](https://api.xstocks.fi/api/v2/public/assets/PMx/price-data) 184.47 × 1.5588 = 287.56, so per token too.

### When the market is closed

[KSSc's history](https://coins.llama.fi/chart/base:0xB200000000000000000000105A1f43ff3605C5De?start=1798113600&span=30&period=4h)
is flat at 22.060 from 24 December's close to 28 December's open (holiday, then weekend). The Chainlink AAPL feed had no
new round from 24 December 17:55 to 28 December 01:00 UTC. A 24h change then is exactly 0, which says nothing.

Splits don't break the change: a token's price is continuous through one (SNDKc,
[history](https://coins.llama.fi/chart/base:0xb200000000000000000000397293Cb8cda9a10c5?start=1795089600&span=12&period=4h):
725.50 an hour before it applied, 708.21 three hours after, no × 8), and it includes dividends, as the holder's value does. So unlike ADR 0017, nothing
is hidden after a multiplier change. Only one split could be observed, on a pool-priced token.

### Recommendation

- **DefiLlama** (100 tokens a call) when `price > 0`, `confidence ≥ 0.8`, `decimals` match and `timestamp` is under 24 h.
- **Else DexScreener:** the deepest pool where the stock is the base token, with $1,000 of liquidity or more (PMc's $12
  pool says $4,288, 15 times too much).
- **Else** "no price": the row shows the amount, stays out of the total, and the tab warns.
- **Frozen** (market closed): the last price is shown, under the footnote of section 5.
- A change of **exactly 0** is shown `—`. A failed `percentage` call keeps the price, with `—`.
- 60 s cache, keyed `chainId:address`, as today (`STOCK_PRICE_CACHE_MAX_ENTRIES` 2,000 → 3,000).
- No `nav_price` fallback: 13 stocks, no change, and up to 6 h old in our list cache.

This changes a rule of `CLAUDE.md` ("never a DEX pool's"): it stays for xStocks (amount in shares), while Coinbase's
per token price is multiplied by **tokens**.

### Worked example

Balances of two public Aerodrome pools
([AAPLc/USDC](https://dexscreener.com/base/0xf5fcb9cdafce67d50afef298f88e709d2b946ba6),
[SNDKc](https://dexscreener.com/base/0x2836e062a3fe75943a7f4a552e2365b98e414e75)), around block 76701877.

| Step | AAPLc, pool `0xF5FC…6BA6` | SNDKc, pool `0x2836…4E75` |
|---|---|---|
| `balanceOf` | 35019215597 | 112590903526 |
| Tokens (/ 10^8) | 350.19215597 | 1,125.90903526 |
| `uiMultiplier()` / 1e18 | 1.000500389301980219 | 8 |
| **Amount** in shares (= `balanceOfUI` / 10^8) | **350.36738837** | **9,007.27228208** |
| DefiLlama, per token | $344.0435 | $705.2109 |
| **Price per share** (/ multiplier) | **$343.87** (AAPLx: $343.71) | **$88.15** (SNDKx: $88.175) |
| **Total** = tokens × price per token | **$120,481** | **$794,003** |
| 24h: total × c / (1 + c) | −$962 (−0.79 %) | +$44,927 (+6.00 %) |
| Wrong: shares × price per token | $120,542 | $6,352,026 |

## 4. Dashboard

- **Any** wallet, EVM or Solana, now asks `POST /api/stocks { accounts }`. Same route; it takes both kinds of address,
  at most 20 of each. Rate limit unit and number unchanged.
- The Stable tab is untouched and doesn't wait: the request is its own, as today. Cost per EVM wallet: 3 `eth_call`
  (cached 60 s), and one for the multipliers of the held stocks.
- Tab states of ADR 0017, with "no Solana wallet" becoming "no wallet".
- One row per token (#104), so a stock held from both issuers is two rows. A third, small line says who and where:

```text
│ Stock             Price      Total  │
│ Apple           $343.87   $120,481  │
│ AAPLc            350.37     −0.79 % │
│ Coinbase · Base                     │
│ Apple           $343.71    $34,371  │
│ AAPLx               100     −0.31 % │
│ xStocks · Solana                    │
```

A stock lent or in a pool doesn't show (out of scope).

## 5. Explore

- `GET /api/stocks/list` → one entry per version: `{ chainId, issuer, address, symbol, name, ticker, logo }`, plus
  `failed: issuers`. Coinbase: only the 247 minted ones. 502 only when **no** list was ever read.
- `POST /api/stocks/prices { tokens: [{ chainId, address }] }`, at most 10, only listed tokens (not a price proxy);
  answers by `chainId:address`. For Base it also reads `uiMultiplier()` (one multicall), to show a price per share.
- **Order:** ADR 0018's (xStocks reversed), each Coinbase version right after the xStock of the same ISIN, then the
  Coinbase-only ones. The first page starts AAPLx, AAPLc, NVDAx, NVDAc...
- Rows get the same "Coinbase · Base" line. Grouping comes later.
- Footnote: "Prices can differ from the stock market, mostly when it is closed." ("On-chain" isn't proven for the 0.8
  prices.)

## 6. Failures

Each list, each wallet and each issuer's prices fail on their own (`Promise.allSettled`).

| What fails | Shown |
|---|---|
| One issuer's list | The other's stocks, and "⚠️ Could not load: Coinbase stocks list" (or "xStocks list") |
| A Base wallet's read, one of its `balanceOf`, or `uiMultiplier()` | The rest, partial total, "wallet 0x1234...abcd (Base)". Never an amount of 0 |
| DefiLlama | DexScreener; a stock with neither: "price of AAPLc" |
| `uiMultiplier()` in Explore | No price for the Base rows, and the warning. xStocks rows unchanged |

## 7. Code steps

Two PRs: one is too big for one run.

1. **Dashboard** (`Refs #115`): Coinbase list, EVM read, prices, `POST /api/stocks`, rows, tab for EVM wallets. Explore
   keeps xStocks only. Unit tests (SNDKc counted once, one issuer failing); live checks in `yarn test:adapters` (list,
   DefiLlama against the share × multiplier, `balanceOfUI` of a pool); smoke data with the two pools above; screenshot;
   `CLAUDE.md`.
2. **Explore** (`Fixes #115`): list and price routes, order, rows, footnote, smoke data, screenshot, `CLAUDE.md`.

Out: buying or selling, lending positions using these stocks, PnL, grouping, the Corporate Actions API.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **DefiLlama first, though it doesn't say how it prices 217 of the 247?** Recommend **yes**, with DexScreener behind it:
   it is the only keyless source that prices them all, and the samples match the share × multiplier.
2. **Hide a 24h change of exactly 0 (market closed)?** Recommend **yes**: `—`, not `0.00 %`.
3. **Explore: only the 247 minted tokens?** Recommend **yes**: nobody can hold the others, and DefiLlama priced none of
   the 100 tried. The Dashboard reads all 569, so a first mint shows at once.
4. **Order in Explore: each AAPLc right after its AAPLx?** Recommend **yes**: easy to compare, a step towards grouping.
5. **Logos from `api.coinbase.com`?** Recommend **yes**, as for xStocks. Coinbase then sees a visitor's IP and which
   logos they load, and the browser may send Coinbase cookies it already holds. Else: the ticker's first letter.
6. **A notice about eligibility?** Coinbase offers these only to eligible non-US persons, and asks apps to apply that
   ([docs](https://docs.base.org/specifications/b20/tokenized-stocks)). Recommend **none**: mallow only shows what a
   wallet holds and prices, with no way to buy. This is a legal call, yours.

## Update (issue #116): Backed bTokens, Dashboard only

Backed is [winding bTokens down](https://backed.fi/news-updates/the-future-is-xstocks-upgrading-btokens) by the end of 2026
and says they stay redeemable during it. On 2026-12-29 the issuer's API still listed them with issuance and redemption
allowed. So a wallet's bTokens are shown like any other stock, with no notice about their replacement
([issue #136](https://github.com/Neozaru/mallow/issues/136)); Explore doesn't list them.

- **List:** fixed, in `src/lib/server/backedStocks.ts` (no new one expected), copied from
  [`/public/assets/<symbol>`](https://api.xstocks.fi/api/v2/public/assets/bCOIN) (`address`, `wrapperAddress`), which the
  issuer's paged list leaves out. Stocks and the S&P 500 fund bCSPX; no bond or treasury token. Ethereum, Arbitrum,
  Avalanche, Base, Gnosis, Polygon and Sonic (the issuer lists no BNB Chain or Fantom deployment).
- **Read:** the same per chain, Base's together with Coinbase's. A bToken's `balanceOf` is already in shares: bMSFT's
  supply on Ethereum, 317.642215162656240000, is 300 × its `multiplier()` 1.058807383875520800. A wrapped one (`wbCOIN`...)
  is an ERC-4626 vault: shares = `convertToAssets(balance)` (wbNVDA on Base: 1 → 1.008949763429125545).
- **Price:** the issuer's [`price-data`](https://api.xstocks.fi/api/v2/public/assets/bMSFT/price-data), **per share**:
  bMSFT `{"quote":460.75}`, [MSFTx](https://api.xstocks.fi/api/v2/public/assets/MSFTx/price-data) 460.715 (per share,
  ADR 0017), although bMSFT's multiplier is 1.059. So value = shares × quote. No 24h change (`—`). No quote, or a split
  of the xStock within 2 days: "no price".
- **Logo:** the xStock's (the bTokens' own answer 403, except bGME's); bCSPX and bNIU show a letter.

Worked example, public Base contracts, quote $96.10:

| Step | bCOIN in the [wbCOIN vault](https://basescan.org/address/0xdec933e2392ad908263e70a386fbf34e703ffe8f) | wbCOIN in an [Aerodrome pool](https://basescan.org/address/0x3B2f708Ca85Ab9aE1529253EaAe0ea33A75B6577) |
|---|---|---|
| `balanceOf` | 172765690289221808869 | 6580373480710374054 |
| Shares (/ 10^18) | 172.7657 (no conversion) | `convertToAssets`: 6.5804 |
| **Total** = shares × $96.10 | **$16,603** | **$632** |

Rejected: DefiLlama as the price (it has one with a 24h change, but doesn't say where from, and said 98.04 for bCOIN
when the issuer said 96.12); a DEX pool (the one pool of $500 or more had $977 of liquidity).
