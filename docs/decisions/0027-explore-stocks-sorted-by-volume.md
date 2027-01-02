# ADR 0027: Explore's stocks sorted by 24h volume

- Status: **Accepted**: the owner asked for the code on
  [PR #174](https://github.com/Neozaru/mallow/pull/174#issuecomment-8303358157), in the same PR as this record.
- Date: 2027-01-02
- Scope: asked by the owner on [PR #174](https://github.com/Neozaru/mallow/pull/174#issuecomment-8302697255). Read-only.
  Replaces the order of [ADR 0018](0018-stocks-in-explore.md) (section 3) and its "no sorting" rule.

**In plain words**

1. Explore > Stocks shows the most traded tokens first.
2. That needs the volume of every listed token before a row is shown, not only of the rows on screen.
3. The app reads them all about every hour and keeps them in memory. No new dependency, key, route or database use.

## Why it is not a small change

On 2027-01-02 the list had 1,554 xStocks and about 247 Coinbase stocks. Reading only the volumes of the rows on screen,
and sorting those, would not put the most traded first, and rows would move at each "Show more".

| Source | Calls for the whole list | Limit |
|---|---|---|
| Jupiter Tokens API (100 mints a call) | 16 | [0.5 a second](https://developers.jup.ag/docs/portal/rate-limits) without a key, shared with the prices and Jupiter Lend |
| DexScreener (one token a call) | about 247 | none found on its [API page](https://docs.dexscreener.com/api/reference) for this endpoint. Third parties say 300 a minute (not verified) |

## Options

| Option | For | Against |
|---|---|---|
| **A. Read every volume about hourly, in the app** (chosen) | Sorted for every visitor | A second background read, beside ADR 0026's. Each server runs its own |
| B. Read them when the list is asked | No timer, nothing read without visitors | The first visitor after a quiet time sees an unsorted or old order |
| C. Sort what visitors have already seen | No extra call | The order depends on who visited: wrong |

## Design (A)

- Started with the server (`src/instrumentation.ts`), as the CoinGecko refresh is. Off with `FEATURE_STOCKS=off`, and with
  `OPPORTUNITIES_REFRESH=off` (browser tests).
- One Jupiter call every 10 s (a fifth of the quota, under 3 minutes in all) and two DexScreener calls a second at most
  (about 2 minutes). A failed call is made once more at the end. After 5 failures in a row the source is left.
- A pass saves its volumes all at once, at its end: the order doesn't move while it runs. The next one starts an hour
  later, or 5 minutes later when a list or a source was left out.
- `GET /api/stocks/list` answers the stocks highest volume first, each with its `volume24h`. Those without one follow, in
  ADR 0018's order. Search results keep this order.
- `POST /api/stocks/prices` answers no volume: the order and the numbers shown come from the same read, and no price
  waits for a volume.
- After a restart, until the first pass has ended: ADR 0018's order and `—`. The list says `volumesPending`, and the
  browser asks it again every minute while it does.
- A failed read keeps the last volume, 3 h at most. Never a warning, never `$0`.
- The two versions of a stock (xStocks, Coinbase) are no longer next to each other.
- The order compares two measures: Jupiter's buys and sells (xStocks) and DexScreener's pools (Coinbase). See
  `src/lib/server/stockVolumes.ts`.

## Answers

1. **A volume up to about an hour old:** yes, it is a sum over 24 hours. A browser also keeps the list for an hour.
2. **Read hourly even without visitors (A), not on demand (B).**
