# ADR 0025: a fallback for a stock token without a price or 24h change

- Status: **Proposed**
- Date: 2026-12-30
- Scope: issue #152. Plan only. Read-only. Would change section 3 of [ADR 0017](0017-tokenized-stocks.md).
- **Replaced** (issue #167): [ADR 0026](0026-stock-prices-kept-ready-and-coingecko-backup.md) adds a backup source, and
  the change borrowed from the xStock (option A) is gone.

**In plain words**

1. The issue asks for the listed stock's last price and previous close, from a free source with no key and no account.
2. **No source found fits.** The keyless ones that answer are internal feeds of a website, or not the listed stock.
3. A free key would not fix it: the free plans read here don't allow showing quotes to visitors.
4. Recommended: **add no source**. Take the missing 24h change from the xStock of the same share, already read today.
5. Nothing changes in the app until you [choose](#questions-for-neozaru).

## 1. Candidates

Tried on 2026-12-30 with a web fetch tool, **not** from mallow's server. "Not read" means what it says.

| Source | Answered without a key | Previous close | Terms and limits |
|---|---|---|---|
| Yahoo [chart](https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1d) | yes | yes | [Forbid](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) collecting data "using any automated means" without permission. Undocumented |
| Robinhood [quotes](https://api.robinhood.com/quotes/?symbols=AAPL) | yes | yes | Undocumented, no published API. Its main user agreement: not read |
| Cboe [delayed quotes](https://cdn-api.cboe.com/api/global/delayed_quotes/quotes/AAPL.json) | no (403) | not seen | Using its content [needs approval and a signed licence](https://www.cboe.com/use-of-content) |
| Nasdaq [quote info](https://api.nasdaq.com/api/quote/AAPL/info?assetclass=stocks) | no answer in 30 s | not seen | Undocumented. Terms: not read |
| CNBC quote service | not tried | not seen | [Bans scraping](https://www.cnbc.com/nbcuniversal-terms-of-service/) in the sections read (paid products). Its market data terms: not read |
| [Stooq](https://stooq.com/q/l/?s=aapl.us&f=sd2t2ohlcvp&h&e=csv) | no (404) | not seen | Reported to need a key since 2026 ([report](https://github.com/pydata/pandas-datareader/issues/1012)) |
| Pyth [Hermes](https://docs.pyth.network/price-feeds/core/upgrade/preparing) | no (401) | - | Needs a key since 2026-08-26 |
| Chainlink on-chain feeds | yes (public contracts) | **no** | See below |
| The issuer's [`price-data`](https://docs.xstocks.fi/developers) (used today) | yes | **no** | `{"quote":94.85}` for bCOIN. "On-chain providers (cached) and Nasdaq" |

What the two that work answered for AAPL: Yahoo `regularMarketPrice` 339.98, `chartPreviousClose` 343.4, `currency`
`USD`, `longName` `Apple Inc.`; Robinhood last trade 339.81, previous close 343.40.

**Chainlink** has [feeds of Coinbase's tokens on Base](https://docs.chain.link/data-feeds/tokenized-equity-feeds/coinbase),
read with a `view` call. They price a **token** (share × multiplier), give no previous close (mallow would search past
rounds and keep a market calendar), and cover few tickers: 19 seen in the
[feed list](https://reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json), with none of GME, CSPX or
NIU, and next to none of the xStocks. No plain "TICKER / USD" stock feed was seen there.

**With a key** (not allowed by the issue without your decision):
[Finnhub](https://finnhub.io/terms-of-service) is "for personal use" and forbids redistributing data or derived results.
[Twelve Data](https://twelvedata.com/terms) forbids commercial use of free tier data, and external display needs an
add-on or a written agreement. Alpha Vantage's terms: not read. No paid price was compared.

## 2. Options

| Option | For | Against |
|---|---|---|
| **A. The xStock's 24h change** (recommended) | No new source, terms, key or cache. Fixes the wbCOIN row of the issue | An on-chain change, not the stock's since the close. Not every row gets one |
| B. Yahoo's keyless endpoint | Does the four rules of the issue as written | Its terms forbid it; can be blocked or change at any time |
| C. Chainlink feeds | Public, on chain | Few tickers, no previous close, more code than the rest together |
| D. A licensed source with a key | Allowed use, documented | A secret, probably a paid plan; a new ADR to pick it |
| E. Display only: `*` and no "not counted" line | Smallest | The 24h total leaves Backed stocks out without saying so |

### Option A in detail

- **Change:** a token without a 24h change takes the one of the xStock with the same ISIN, when Jupiter gives that xStock
  a usable price (ADR 0017's rules, split protection included). For Backed bTokens (7 of the 9 have one: not bCSPX or
  bNIU) and for Coinbase tokens without a change. `*` in front of the change.
- **Price:** unchanged. An issuer's quote gets `*` in front: `*$94.68`. The quote is per share, so it is multiplied by
  shares, as today.
- **Still `—`:** bCSPX, bNIU, and an xStock that Jupiter can't price. A Coinbase token without a price stays "no price".
- **Display:** the "24h: N stocks not counted" line goes. One note under the table: "* not a market price of this token:
  the issuer's quote, or the change of the xStock of the same share. —: not in the 24h total."
- **Reads:** the Dashboard and Explore also read the xStocks list and the matching mints at Jupiter, in the same batched
  call and caches. Explore still takes at most 10 tokens a request.
- **What it estimates:** the value 24h ago is `value / (1 + change)`, with a change from another token of the same share.

Rule 2 of the issue ("use the public stock's last price") is only met as far as the issuer's quote is that price. The
issuer says it comes from on-chain providers and Nasdaq, so it is not guaranteed.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **Which option?** Recommend **A**. It removes the line without showing data mallow isn't allowed to show.
2. **If you prefer B**, you accept that Yahoo's terms forbid it. The match would be by ticker, checked against
   `longName`, `currency` = `USD` and a US exchange (it gives no ISIN); Coinbase's list has no ticker, so its symbol
   without the final `c`, checked by name.
3. **The note's wording under A?** Recommend **as written**.
