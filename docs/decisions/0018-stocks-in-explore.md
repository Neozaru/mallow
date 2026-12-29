# ADR 0018: a Stocks tab in Explore, listing every xStock

- Status: **Proposed**
- Date: 2026-12-29
- Scope: issue #111. Plan only. Read-only. Extends ADR 0017, which left Explore out.

**In plain words**

1. Explore gets the Stable / Stocks switch. Stocks lists every xStock: logo, name, symbol, price, 24h change.
2. The list shows first. Prices are asked only for the rows on screen, 10 at a time.
3. The first rows are the issuer's oldest listings (Apple, Nvidia, Microsoft...). Search covers the whole list.
4. Two new read routes. Same price rules, caches and sources as ADR 0017. No new dependency, key or server state.
5. One code PR. The [questions](#questions-for-neozaru) at the end each have a recommendation.

Samples are live answers of 2026-12-29, one moment's numbers.

## 1. Server routes

| Option | For | Against |
|---|---|---|
| **A. A list route and a price route** (recommended) | The list shows without prices; search is instant and costs no request; prices only for rows on screen | The whole list goes to the browser (about 250 KB before compression, estimated) |
| B. One route: search, pages and prices on the server | Small answers | Each search is a request; a slow or failed price holds back the list |
| C. A `mints` body on `POST /api/stocks` | No new file | One route with two meanings and two rate limit units; the list still needs a `GET` |

Recommendation, **A**:

- `GET /api/stocks/list` → one entry per xStock: `{ address, symbol, name, ticker, logo }`, from `getStockList()`
  (6 h cache, a failed refresh keeps the last list). Never read → HTTP 502, never an empty list.
- `POST /api/stocks/prices { mints }`, at most 10 → `{ prices: { [mint]: StockPrice }, failed: symbols[] }`. A mint that
  is not in the issuer's list is refused (400): it is not a price proxy. List not readable → 502.
- Rate limits per visitor and minute: `stock-list` 60 requests, `stock-prices` 150 tokens (15 pages). Neither route has
  `force`.

## 2. Prices and how many calls

The rules of ADR 0017 (section 3) through `getStockPrices`: Jupiter when liquidity is at least $1,000, else the issuer's
quote (`*`, no 24h change), else `—`. 60 s cache, shared with the Dashboard and between visitors.

The issuer's quote costs two calls per token (quote and upcoming splits), so the page size is the bound:

| Rows per request | Jupiter calls | Issuer calls, worst case |
|---|---|---|
| **10** (recommended) | 1 | 20 |
| 20 | 1 | 40 |
| 50 | 1 | 100 |

| One visit | Jupiter calls |
|---|---|
| Explore, Stable tab | 0 |
| Stocks tab, first page | 1 (0 if asked in the last 60 s) |
| Each "Show more" | at most 1 |
| Each search, after a 500 ms pause | at most 1 (the first 10 matches) |

Jupiter allows [0.5 request a second](https://developers.jup.ag/docs/price) without a key, shared by all visitors with
the Dashboard and Jupiter Lend. When it answers 429, the issuer's quote is used, within the bound above.

`getStockPrices` gets one change: it remembers that a price is missing because a read failed, so that Explore can warn.
A token that simply has no price shows `—` without a warning.

Rejected: Jupiter only in Explore (4 of rows 12 to 20 would show `—` today); at most N issuer quotes per request (a
row's price would depend on its neighbours).

## 3. Order of the list

**Recommended: the issuer's list, reversed.** The list looks newest first:
[its first page](https://api.xstocks.fi/api/v2/public/assets?page=0) starts with BMNPx, Z.AIx, IAMx, and [its last one](https://api.xstocks.fi/api/v2/public/assets?page=15)
ends with `..., AVGOx, GOOGLx, METAx, AMZNx, MSFTx, NVDAx, AAPLx`. So reversed, the first 10 rows are AAPLx, NVDAx,
MSFTx, AMZNx, METAx, GOOGLx, AVGOx, TSLAx, BRK.Bx, UNHx.

[Jupiter on 2026-12-29](https://api.jup.ag/price/v3?ids=XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp,Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh,XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX,Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg,Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu,XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN,XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo,XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB,Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x,XszvaiXGPwvk2nwb3o9C1CX4K6zH8sez11E6uyup6fe,XsGVi5eo1Dh2zUpic4qACcjuWGjNv8GCt3dm5XcX6Dn,XszjVtyhowGjSC5odCqBpW1CtXXwXjYokymrk7fGKD3,XsMAqkcKsUewDrzVkait4e5u4y8REgtyS7jWgCpLV2C,XsApJFV9MAktqnAc6jqzsHVujxkGm9xcSUffaBoYLKC):
all 10 pass the $1,000 rule (the thinnest, UNHx, has $4,273), so the first page costs no issuer call. Further down,
JNJx ($19), HDx ($117), JPMx ($549) and MAx ($897) don't.

The issuer doesn't document this order. If it changes, the page still works, in another order.

Rejected: alphabetical (little-known names first); a hand-picked list in the config (someone has to maintain it, and it
is a choice of stocks); by liquidity or market value (needs every price, or another source).

## 4. The tab

- The switch of the Dashboard, moved to a shared component. Stable is the default and unchanged; Stocks is always
  clickable. The choice is neither saved nor in the URL.
- One row per xStock: logo (or first letter), name and symbol, price, 24h change in %. No APY, no amount. Logo and
  change are drawn as on the Dashboard.
- Prices in USD: Explore has no currency switch.
- Search on name and symbol, over the whole list. 10 rows, then "Show more", for the list and for search results.
- No sorting: only part of the list has a price.

```text
┌──────────────────────────────────┐
│ [ Stable ]  [▓ Stocks ▓]         │
│ 🔍 Search...                     │
│ Stock           Price        24h │
│ Apple         $343.73     −0.65% │
│ AAPLx                            │
│ NVIDIA        $142.17     +2.15% │
│ NVDAx                            │
│           [ Show more ]          │
│ On-chain prices. They can differ │
│ from the stock market...         │
└──────────────────────────────────┘
```

| What happens | Shown |
|---|---|
| List loading | the spinner |
| List not read | "⚠️ Could not load: xStocks list." No table |
| Search with no match | "No stock matches." |
| Price loading | `…` in the price and 24h cells |
| A token without a price or a change | `—`, never `0` |
| A price read failed, or the price route failed or answered 429 | `—` and "⚠️ Could not load: price of ..." |

The footnotes stay: "On-chain prices. They can differ from the stock market, mostly when it is closed." and
"\* issuer price".

## 5. Tests and code step

One PR (`Fixes #111`):

- Unit: list route (shape, never read), price route (unknown mint, more than 10, rate limit, failed read), and the
  number of Jupiter calls of a visit (first page, the same again, "Show more").
- Smoke: search, "Show more", a failed list, a missing price, and the price requests of one visit. `e2e:record` saves a
  **shortened** list (30 stocks, not 1,500) and the prices of those.
- Screenshot: `explore-stocks` in `e2e/shots.spec.ts`.
- Docs: the two routes in `CLAUDE.md`, and ADR 0017's "not designed: ... Explore" line points here.

Still out: buying or selling, other issuers and chains, a page per stock, 1W change.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **Order: the issuer's list reversed, or your own list of tickers first?** Recommend **reversed**: nothing to maintain.
   SPYx and QQQx are then further down, found by search.
2. **Rows per page: 10 or 20?** Recommend **10**: at most 20 issuer calls a request, and none for the first page today.
3. **Issuer quote in Explore?** Recommend **yes**, as on the Dashboard.
