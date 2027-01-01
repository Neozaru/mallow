# ADR 0017: tokenized stocks (xStocks on Solana) in a Stocks tab of the Dashboard

- Status: **Proposed**
- Date: 2026-12-29
- Scope: issue #104. Plan only. Read-only.

**In plain words**

1. The Dashboard gets two tabs, Stable and Stocks. Stocks is grayed out when your Solana wallets hold no xStock.
2. Which tokens are real comes from the issuer's own public list, matched by address, never by name.
3. The amount includes dividends and splits. The price is per share (Jupiter; the issuer's quote when Jupiter has none).
4. A failed read or price shows a warning and a partial total, never 0. No new dependency, no required secret.
5. Two code PRs. The [questions](#questions-for-neozaru) at the end each have a recommendation.

All samples below are live answers of 2026-12-29 around 01:15 UTC (a Tuesday, US market closed), trimmed. They are one
moment's numbers. This run could not send a JSON-RPC call, so no sample comes straight from a Solana RPC.

## 1. Stock list

**Source:** the issuer's public API, `GET https://api.xstocks.fi/api/v2/public/assets?page=N`
([docs](https://docs.xstocks.fi/apis/openapi): public, no key, no rate limit stated). 16 pages (0 to 15), about 1,500
listings; `page.hasNextPage` ends it.

```json
{ "nodes": [{ "name": "Apple xStock", "symbol": "AAPLx", "underlyingSymbol": "AAPL", "underlyingIsin": "US0378331005",
    "logo": "https://xstocks-metadata.backed.fi/logos/tokens/AAPLx.png",
    "deployments": [{ "network": "Solana", "address": "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp" }] }],
  "page": { "currentPage": 0, "hasNextPage": true } }
```

**Kept up to date** by reading it on the server, with a 6 h in-memory `lru-cache`. A new listing shows within 6 h. If a
refresh fails, the last good list stays. A list with a missing page or no asset counts as failed, never as a short list.

**Shape** (the ISIN of the underlying share is the same across issuers):

```ts
type Stock = { isin: string; ticker: string; name: string; versions: StockVersion[] }
type StockVersion = { issuer: 'xstocks'; chain: 'solana'; address: SolanaAddress; symbol: string; logo: string | null }
```

**Logos** (issue #110): the list's `logo`, kept only as `https` on the issuer's logo host (`mallow.config`), else `null`.
The browser loads it from there, with no referrer: the issuer can see a visitor's IP address and which stocks' logos
they load, never a wallet address. A missing or broken logo shows the ticker's first letter. Rejected: serving them
through mallow (a new image route with its cache and rate limit, or `next/image`, which caches on disk); copies in
`public/` (a new listing would have none).

Rejected: a token search (anyone can create a fake "AAPLx"); a committed file (about 1,500 addresses nobody can review,
a scheduled job to refresh it, and until then a newly listed stock is missing without a warning).

## 2. Amount

xStocks are Token-2022 with a multiplier. The raw balance never changes; a dividend or a split raises the multiplier
([issuer](https://docs.xstocks.fi/docs/dividends-and-stock-splits)). `amount = raw / 10^decimals × multiplier`.

The app doesn't compute it: it shows the RPC's `uiAmount`, which applies the multiplier in force
([RPC node code](https://github.com/anza-xyz/agave/blob/master/account-decoder/src/parse_token.rs),
[Solana guide](https://solana.com/docs/tokens/extensions/scaled-ui-amount/integration-guide)). The existing Solana read
(`getTokenAccountsByOwner`, ADR 0016, section 7) already returns it.

[`GET /public/assets/AAPLx/multiplier?network=Solana`](https://api.xstocks.fi/api/v2/public/assets/AAPLx/multiplier?network=Solana):

```json
{ "currentMultiplier": 1.0038023030588032, "newMultiplier": 0, "activationDateTime": 0, "reason": null }
```

## 3. Price and 24h change

| Source | Price is per | 24h change | 1W later | Coverage, limits, key |
|---|---|---|---|---|
| **Jupiter Price v3** | share | yes, in percent | no history | 50 tokens a call; [0.5 req/s](https://developers.jup.ag/docs/price) without a key |
| **Issuer `price-data`** | share | no | no | every listing; one per call; no limit stated; no key |
| **Kraken public API** | share | from hourly candles | daily candles | under 200 xStocks; [call counter](https://docs.kraken.com/api/docs/guides/spot-rest-ratelimits); no key |

**"Per share" is measured, not documented.** NFLXx has a multiplier of 10 since a
[split](https://api.xstocks.fi/api/v2/public/corporate-actions/history?symbol=NFLXx): Jupiter said 64.18, Kraken 64.51,
the issuer 64.545. A DEX pool price is **per raw token** ([DexScreener](https://api.dexscreener.com/tokens/v1/solana/XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL):
648.24), so using it with `uiAmount` would count the multiplier twice. So `value = uiAmount × price per share`.

**Jupiter**, `GET https://api.jup.ag/price/v3?ids=<mints>` ([docs](https://developers.jup.ag/docs/price)):

```json
{ "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp": { "usdPrice": 343.5559888949208, "priceChange24h": -0.3063242898152656,
  "liquidity": 524744.208927502, "decimals": 8, "blockId": 487208886,
  "scaledUiConfig": { "multiplier": 1.0032690125398187, "newMultiplier": 1.0038023030588032,
    "newMultiplierEffectiveAt": "2026-11-12T01:30:00Z", "usdPricePrescaled": 344.86229288236615 } } }
```

`usdPricePrescaled` (per raw token) = `usdPrice × 1.0038023…`. The multiplier in force is `newMultiplier` once its date
has passed, not `multiplier`.

It can be missing or bad. The docs say a token without a reliable price, or not traded for 7 days, is left out. Live:
[WMSx](https://api.jup.ag/price/v3?ids=Xs6debZjNw2y4JX8ryFWUhZgXCSjfbWdWe9r72jNjU1) came back **with no `usdPrice`**,
and [Z.AIx](https://api.jup.ag/price/v3?ids=Xs26LasF3vyuqPoV2xXcA7tNALhNc8zD3ReKfuXDnTo) with `usdPrice` 56.85, no
`liquidity`, no `priceChange24h` and a `blockId` days old: 13 % above the issuer's quote of 50.24.

**Issuer**, [`GET /public/assets/AAPLx/price-data`](https://api.xstocks.fi/api/v2/public/assets/AAPLx/price-data)
("latest indicative price"): `{"quote":343.38}`. Its currency isn't stated. It looks like USD, also for a share listed in
Hong Kong (Z.AIx); the code PR checks that.

**Kraken**, `GET https://api.kraken.com/0/public/Ticker?pair=AAPLxUSD&asset_class=tokenized_asset`, and
[`OHLC`](https://docs.kraken.com/api/docs/rest-api/get-ohlc-data) with `interval=1440`
(`[time, open, high, low, close, vwap, volume, count]`):

```json
{ "result": { "AAPLxUSD": { "a": ["343.37","2","2.000"], "b": ["343.35","2","2.000"], "c": ["343.31","0.030742"] } }, "error": [] }
[1798502400,"344.08","344.08","343.18","343.42","343.50","242.447688",259]
```

Rejected: Kraken as the main source (too few of the listings; WMSx: `Unknown asset pair`); DEX pool prices (per raw
token); Pyth ([needs a key](https://docs.pyth.network/price-feeds/core/api-instances-and-providers/hermes)).

### Recommendation

- **Jupiter** when it gives `usdPrice` and `liquidity` of at least $1,000 (question 3).
- **Else the issuer's quote**, marked "issuer price", with no 24h change. Also when Jupiter fails or answers 429.
- **Neither:** the row shows the amount and "no price", stays out of the total, and the tab warns.
- **Splits and dividends:** hide the change (`—`) for 25 h after `newMultiplierEffectiveAt`. Whether Jupiter's change
  is per share or per raw token is **not verified** (no multiplier changed that day), so it can't be corrected safely.
- **Issuer quote during a split:** the share price can split before the multiplier moves, which would look like a loss.
  No issuer price when `/public/corporate-actions/upcoming?symbol=…` lists a split within 2 days.
- **Weekends:** Jupiter keeps pricing from on-chain trades, which can differ from the last close. It is shown, with the
  footnote "On-chain prices. They can differ from the stock market, mostly when it is closed."
- **Old:** our cache holds a price 60 s and never serves an older one instead of a failed call. Jupiter's own 7 day rule
  and the $1,000 rule cover the rest; there is no age check on `blockId`.
- **1W later:** Jupiter can't. Candidates: Kraken daily candles (listed stocks only), or
  [GeckoTerminal pool candles](https://api.geckoterminal.com/api/v2/networks/solana/pools/7RQXW5KEBgHCcy1eSNs1Kh7BWaEL46q8jb9t18S151bL/ohlcv/day?limit=3&token=XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL)
  (no key; per raw token, NFLXx closes near 641, so a change in % already includes splits and dividends). Decided in its
  own issue.

**Update (issue #152, [ADR 0025](0025-public-stock-price-fallback.md), option A):** a bToken or a Coinbase token without
a 24h change takes the one of the xStock of the same ISIN, when Jupiter gives that xStock a usable price (the rules
above). It is marked `*`, as an issuer price now is, in front of the number. The "24h: N stocks not counted" line of
section 4 is gone: one note under the table says what `*` and `—` mean.

**Update (issue #167, [ADR 0026](0026-stock-prices-kept-ready-and-coingecko-backup.md)):** a saved price is served for up
to 1 h while it is read again, also when its source fails. A stock without its own price or change takes CoinGecko's,
marked `*`. The orange total and warning box of section 5 are gone: a `*` on the total, and a note under the table.

### Worked example: AAPLx

The Raydium AAPLx/USDC pool (a public program account), read through
[Jupiter's holdings API](https://api.jup.ag/ultra/v1/holdings/ApniVWuZbZoruTAJdyJcLBA4AVw4DKGdV5fHxo6qrAZT):

```json
{ "account": "69u6oEwRayMozqCWF9Vny6qiYN5f18pZVUtboaDJkXuj", "amount": "33266799437", "uiAmountString": "333.9328989",
  "decimals": 8, "programId": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }
```

| Step | Value |
|---|---|
| Raw balance / 10^8 | 332.66799437 tokens |
| × multiplier 1.0038023030588032 = `uiAmount` | **333.9329 AAPL** |
| Price per share (Jupiter) | **$343.56** |
| Total = 333.9328989 × 343.5559888949208 | **$114,725** |
| 24h: total × c / (1 + c), c = −0.0030632429 | **−$353 (−0.31 %)** |

## 4. Dashboard

- A new `DashboardTabs` above the header wraps what `PortfolioView` and `WalletView` show today. The Stable tab stays
  `AllBalances`, kept mounted (hidden) so its sorting and toggle survive. Its one change: the currency switch's state
  moves up, so both tabs share it. The tab isn't in the URL or saved: a reload opens Stable.
- Same wallets, **Add** and **Sources** buttons, saved or watched address (`/dashboard/<address>`). The first visit
  screen (no wallet) has no switch. Stocks come from Solana wallets only.
- New `src/components/StockBalances.tsx` and `src/hooks/useStocks.ts`. New route `POST /api/stocks { accounts }` (at most
  20, validated, `rateLimited(req, res, 'stocks', accounts.length)`, `force=1`): the server reads each wallet's token
  accounts (the call and 60 s cache of `/api/solana/balances`), keeps the listed mints, adds prices (60 s cache). One
  route, because the list is too long for `/api/solana/balances` (100 mints). Nothing new is stored in the browser, so
  saved data and exports load unchanged.
- Stocks are not yield positions and their mints are in no stablecoin list, so they can't reach the APY, the Stable
  total or its exposure chart.

**Tab state** (always visible):

| State | Stocks tab |
|---|---|
| Loading | grayed, "Stocks …", not clickable |
| Loaded, nothing held, no failure (or no Solana wallet) | grayed, not clickable |
| Loaded, something held | clickable |
| Any failure (list, wallet read, route) | clickable, "Stocks ⚠️", the tab says what failed |

"Held" = worth at least $1, as small balances are hidden in Stable; without a price, at least 0.001 share.

**The tab on a phone** (one row per token, amounts summed over wallets, sorted by total):

```text
┌──────────────────────────────────┐
│ [ Stable ]  [▓ Stocks ▓]         │
│ ┌──────────────────────────────┐ │
│ │ $123,751                     │ │
│ │ −$474 (−0.38 %) 24h          │ │
│ └──────────────────────────────┘ │
│ [ + Add ]        [ Sources (2) ] │
│ Stock        Price        Total  │
│ Apple        $343.56   $114,725  │
│ AAPLx        333.93      −0.31 % │
│ Netflix      $64.18      $9,026  │
│ NFLXx        140.64      −1.33 % │
└──────────────────────────────────┘
```

A row has the logo, then two lines in each column: name (cut with … when too long) and symbol, price and amount, total and 24h change (%). An issuer price is
marked `*` next to the price, explained under the table (issue #108).

The tab's 24h figure sums the rows that have a change; if some don't, it says "24h: 1 stock not counted". The currency
switch converts amounts at today's rate; the % stays the USD one.

## 5. Failures

As today: an amber total and "⚠️ Partial total. Could not load: …" naming the wallet, "xStocks list" or "price of
WMSx". When nothing could be read, the total shows `—`, not `$0`. A failed read is never "nothing held": the tab stays
clickable (table above). A missing 24h change is `—`, never `0 %`.

## 6. Tests

- Unit: list parsing (all pages, a bad page fails), price choice (thin, missing, split window), `value` from recorded
  samples (the multiplier counted once, on NFLXx), "held" rule, route validation and rate limit.
- Live: list and both price sources checked in `yarn test:adapters`, so protocol-watch reports a breakage.
- Smoke: `e2e:record` also saves the route's answer; totals are computed from it, apart from the app's code. A tab
  screenshot in `e2e/shots.spec.ts`. The wallet already there holds no stock: it covers the grayed tab.
- Test wallets, public and no person's: the Raydium pools
  `ApniVWuZbZoruTAJdyJcLBA4AVw4DKGdV5fHxo6qrAZT` (AAPLx,
  [source](https://api.dexscreener.com/tokens/v1/solana/XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp)) and
  `7RQXW5KEBgHCcy1eSNs1Kh7BWaEL46q8jb9t18S151bL` (NFLXx, multiplier 10,
  [source](https://api.dexscreener.com/tokens/v1/solana/XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL)). The code PR
  first checks that the plain RPC returns their token accounts.

## 7. Messaging

Lands with the tab. Nothing gets longer (characters).

| Where | Today | New |
|---|---|---|
| README, line 3 | Mallow is a stablecoin-centric portfolio tracker for web3 wallets and platforms. (80) | Mallow tracks stablecoin yield and RWA across web3 wallets and platforms. (73) |
| README, line 5 | The vision is to help people achieve beat inflation and bonds on their cash, with good risk-adjusted on-chain opportunities. (124) | The vision is to help people beat inflation and bonds on their cash, with good risk-adjusted on-chain opportunities. (116) |
| Landing, `h1` | Do (s)more with your stablecoins (32) | Do (s)more with stables + RWA (29) |
| Landing, hero line | Beat inflation and become free, leveraging the power of web3 (60) | Stablecoin yield + RWA to beat inflation and become free (56) |
| Landing, first card | Connect your Web3 wallets and see all your stablecoins in one place. (68) | Add your wallets and see stablecoins and stocks in one place. (61) |

## Other issuers and chains, later

A stock already holds a list of versions keyed by ISIN, so another issuer (Ondo...) is one more list source that adds
versions, and grouping them into one expandable row is a UI change. Another chain adds a `chain` value, its own balance
read (`balanceOf`, plus that token's share ratio) and a price per share. Each issuer and chain needs its own proof of
what its price is per. Also not designed: buy price, PnL, trading, exchange accounts.

**Update (issue #111):** Explore, left out here, now has a Stocks tab listing every xStock, with the price rules, caches
and sources above: [ADR 0018](0018-stocks-in-explore.md).

## Code steps

Two PRs: one is too big for one run.

1. **Server** (`Refs #104`): stock list, price choice, `POST /api/stocks`, limits, unit and live tests; `CLAUDE.md`
   (the new in-memory caches and route).
2. **Dashboard** (`Fixes #104`): tabs, shared currency, Stocks tab, smoke data and screenshot, README, landing page.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **Stock list read live from the issuer, or committed in the config** (as the issue's file list suggests)? Recommend
   **live**: always current, nothing to maintain. The config holds the list's URL.
2. **Issuer quote when Jupiter has no price?** Recommend **yes**: a value without a 24h change beats a partial total.
3. **Thin market: below what liquidity is Jupiter's price ignored?** Recommend **$1,000**: NFLXx ($3,500) was within
   0.6 % of the issuer's quote; Z.AIx (none) was 13 % off.
4. **Hide stocks worth under $1?** Recommend **yes**, as in Stable.
5. **A Jupiter API key?** Recommend **none now**. All visitors share the server's 30 calls a minute (with Jupiter Lend);
   an optional `JUPITER_API_KEY` if 429s appear (ADR 0016, question 4).
6. **The wording in section 7?** Recommend **as written**.
