# ADR 0022: PostgreSQL, and the opportunities kept in it

- Status: accepted. The owner decided on issue #128: a database server (not SQLite), PostgreSQL, opportunities first,
  this ADR in the same PR as the code. Merging accepts the other choices below.
- Date: 2026-12-29
- Amends ADR 0003 ("no database, no job"). Number 0021 is the accounts ADR (PR #122), which moves to this database later.

## Problem

Adapter results were in memory only, for 10 minutes at most (30 s for Pendle): a restart emptied them, the first
visitor waited for every source, and a source that was down showed an error even if it had answered minutes earlier.

## Decision

### Database

- **PostgreSQL 18** ([official image](https://raw.githubusercontent.com/docker-library/official-images/master/library/postgres),
  pinned `18.7-alpine3.25`), next to the app in `deploy/compose.yaml`: one server per environment (own volume, user,
  password, internal network), no published port, no Watchtower label, small memory settings.
- **Optional.** `DATABASE_URL` (server only). Unset: the app works as before. Down or slow (2 s to connect, 3 s per
  query): it works from memory, logs one line, leaves the database alone for 30 s, and reconnects by itself.
- **Client: [`pg`](https://github.com/brianc/node-postgres)** (new dependency; `@types/pg` for development). MIT, the
  most used PostgreSQL client for Node, maintained, and known to Next as a server package. No ORM.
  Rejected: [`postgres`](https://github.com/porsager/postgres) (as good, but `pg` is what more libraries accept, should
  accounts need one); Prisma or Drizzle (much more than two queries need).
- **Migrations:** a list in `src/lib/server/db/migrations.ts`, applied on first use in one transaction under an advisory
  lock, recorded in `schema_migrations`. Safe to run twice or by two processes. In TypeScript, so that the build
  carries them. Rejected: `node-pg-migrate` (one more dependency, reads files at run time) for about 30 lines.
- **Accounts later** use `queryDatabase` and add a migration. Nothing is built for them here.
- **No backup:** everything in it can be fetched again. **Accounts will need one.**

### Opportunities

- One row per adapter: its last good result, in the wire format of the API, and when it was read. No history.
- **Reads:** memory, then the database, and the source only when nothing is saved. `force=1` reads the source and
  saves; if the source fails, the saved result is served.
- **Refresh** (`src/instrumentation.ts`, only with a database): every adapter at start, dependencies first, one second
  apart, three at a time; then every hour ±10 % (`OPPORTUNITIES_REFRESH_INTERVAL_MS`), 5 min after a failure or a
  partial result. A source that has not answered after 2 min counts as failed.
- **Failure:** nothing is overwritten. A partial result keeps the opportunities of the chain that failed, dated from
  their last good read. A result computed without one of its dependencies never replaces a good one.
- **Old data:** the answer carries `stale`, and Explore and the Dashboard name the source and its age, when the last
  refresh failed, a chain is kept from before, or the data is over 2 h old.
- **No longer shown after 24 h** (also the part kept of a failing chain): then it is an error as before. A day covers a
  night's outage; APYs older than that could mislead.
- **Format:** a row of another `SAVED_FORMAT`, or missing a field an opportunity has today, is ignored and fetched
  again. The type check fails when a field is added without saying what old rows do.
- **One Next process**, as for the caches: with several, each would refresh.

### Fresh values (`rateToPrincipal`)

It values positions, so an older rate changes a total by what the rate moved since.

- **Vault and savings shares** grow with their APY: at 15 %, 0.0016 % in an hour ($0.16 per $10,000). Not noticeable.
  After a whole day without a refresh, 0.04 %, and the page then says the data is old.
- **Pendle** (was 30 s): no stablecoin PT market of our list is active on 2026-12-29 (all rows have expired: rate 1), so
  nothing changes today. For an active market, the
  [hourly prices of a USDe PT](https://api-v2.pendle.finance/core/v4/1/prices/0x65bc0a0cf38ecdfc95e553de01af01a56da225ce/ohlcv?time_frame=hour)
  moved 0.05 % or less from one hour to the next over 48 h, except one dip (−0.26 %, then +0.21 % the hour after). The
  price is in USD, so it only approximates the rate we use. Accepted: **one interval for all**. Rejected: a shorter one for Pendle, more
  calls for rows that are all expired. Look again if an active market joins the list.
- Balances are still read from the chain every time (60 s cache), and Morpho and Beefy rates move as vault shares do.

## Consequences

- A restart serves the saved results at once. First Explore load after a restart, one run each on public RPCs: 6.7 s
  without the database, 2.6 s with it.
- Sources are read about 24 times a day per adapter even with no visitor, and no more often with many.
- APYs can be an hour old. The server holds one more container per environment (256 MB at most).
- Tests of the database run when `TEST_DATABASE_URL` is set: CI starts a PostgreSQL service for them.
