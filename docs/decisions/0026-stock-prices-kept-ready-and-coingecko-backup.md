# ADR 0026: stock prices served at once, and CoinGecko as the backup price

- Status: **Proposed** (merging the code accepts it)
- Date: 2027-01-01
- Scope: issue #167. Read-only. Replaces option A of [ADR 0025](0025-public-stock-price-fallback.md) and the "never an
  older price" rule of [ADR 0017](0017-tokenized-stocks.md). The owner asked for the code and this record in one PR.

**In plain words**

1. A stock shows the token's own price. Without one, CoinGecko's price for the same share, marked `*`. Else "no price".
2. A saved price is shown at once and read again behind the answer.
3. CoinGecko's free plan doesn't clearly allow all of this: see [Terms](#terms).

## Order of the price and of the 24h change

The token's own source (unchanged), else CoinGecko, else none. This also replaces the change borrowed from the xStock.
No other backup: no xStock price, no Chainlink, no Yahoo, TradingView, Robinhood or Alpha Vantage (their terms forbid
it, issue #167). `src/lib/server/stockBackup.ts` is the one place to add a source.

## CoinGecko

`GET https://api.coingecko.com/api/v3/rwas/markets?vs_currency=usd&per_page=250&symbols=…`
([docs](https://docs.coingecko.com/demo/reference/rwas-markets)): up to 250 stocks or ETFs a call, each with a USD price
and a 24h change of the **tokenized** stock, combined over its issuers, not the exchange's.

- **Per share**, measured on 2027-01-01, not documented: NFLXx (multiplier 10) was 61.35 at Jupiter (about 613 per raw
  token) and NFLX 62.11 here. So `value = shares × price`, for every issuer. `yarn test:adapters` checks it.
- **Ticker and name** must both match. Names match when one's words start the other's, legal words aside. Six popular
  ones are written otherwise (AMD, GLD, MSTR, QQQ, SPY, TQQQ): both names are listed in `coingeckoStocks.ts`.
- **Splits:** no backup price or change within 2 days of a split in the issuer's corporate actions, or when they can't
  be checked. A Coinbase stock is checked through the xStock of the same ISIN: while the xStocks list has never been
  read, it has no backup.
- **Memory only**, dropped after 24 h without a refresh. Never PostgreSQL.

## Refresh and budget

With `COINGECKO_API_KEY` (free Demo key, sent as a header) one call every 5 minutes
(`COINGECKO_REFRESH_MINUTES`) asks the popular stocks (40, a fixed list) and the ones held or viewed in the last 7 days
(at most 200). That is about 8,900 calls in a 31 day month, of [10,000](https://www.coingecko.com/en/api/pricing). A
stock not read yet costs one more call when a visitor needs its backup. Those calls aren't capped and have about 1,100
to share: if CoinGecko starts refusing, raise the interval. After a failure calls stop, twice as long each time, up to
1 h; after a 429 the first wait is the interval.

Without the key nothing is scheduled, as CoinGecko asks of
[keyless use](https://docs.coingecko.com/docs/keyless-public-api): a backup price is read when a visitor needs it.

Each server that has the key spends its own budget: with one key on staging and prod, raise the interval.

## Saved prices (the token's own)

| Age | What the route does |
|---|---|
| under 60 s | serves it |
| 60 s to 1 h | serves it at once, reads the source behind |
| over 1 h, with a CoinGecko price | serves CoinGecko's `*` at once, reads the source behind |
| over 1 h without one, or never read | reads the source first |

"With a CoinGecko price" means one that may be shown: near a split, or when splits can't be checked, the source is read
first.

- **1 h:** an unmarked price shouldn't be much older than that.
- A source that fails leaves the saved price, up to the same 1 h. One that answers "no price" removes it.
- **Never across a split:** a saved price is dropped once Jupiter's announced multiplier change takes effect, or when
  the issuer announces a split.
- In memory: lost on a restart, then each stock is read once again.

The page isn't told to ask again: the newer price shows on its next request.

## Total

No orange total and no warning box in the Stocks tab. `*` on the total when a row has no price, or a wallet or list
couldn't be read, with what is missing under the table. A backup price alone adds none.

## Terms

[API terms](https://www.coingecko.com/en/api_terms) (version of 2025-09-05), read 2027-01-01 through a web fetch tool
that summarises long pages. Done as asked: "Powered by CoinGecko" where its data is shown (4.3), a refresh at least
every 24 h (6.1.1), nothing stored on disk (6.1.2 asks for encryption).

**What may forbid this use**, for the owner to judge:

- **7.1:** a product used by others needs a user agreement and a privacy policy that name CoinGecko's API and disclaim
  its liability. mallow has neither.
- **6.2:** data may not be copied, stored or "derived from" beyond what is expressly allowed. mallow multiplies the
  price by an amount and converts it to the display currency.
- **Plan:** the [pricing page](https://www.coingecko.com/en/api/pricing) shows a "Commercial" licence from the paid
  plans; the Demo column's licence cell is empty.
- **No key:** keyless calls are "not recommended for production environments". Set a key in production.

To switch the backup off, remove the calls to `withBackup`; without a key, no call is scheduled.

## Rejected

- Polling each token's own source in the background: many calls to keyless sources (the issuer's quote is one per
  token), and the CoinGecko list already answers when a saved price is too old.
- Keeping prices in PostgreSQL: CoinGecko's terms, and an own price is soon too old to serve.
- A liquidity threshold on CoinGecko's price: it gives volume, not liquidity. Not checked how thin a stock can be.

## Known limits

- CoinGecko has about half of mallow's stocks (issue #167), not bCSPX or bNIU.
- A Coinbase stock with no xStock has no split calendar: its backup isn't protected around a split.
- A name written another way gets no backup.
