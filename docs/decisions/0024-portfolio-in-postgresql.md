# ADR 0024: the portfolio kept in PostgreSQL, under a secret id the user never sees

- Status: accepted. The owner decided on issue #138: no email and no password, a secret id the user never sees, stored
  readable, behind a feature flag on by default, this ADR in the same PR as the code. Merging accepts the other choices
  below.
- Date: 2026-12-30
- Amends ADR 0022: the database now also holds something that can't be fetched again from a source.

## Problem

The portfolio (wallets, manual positions, exchange keys) is only in the browser's local storage. Features to come
(alerts, portfolio history) need it on the server while mallow is closed. Accounts (ADR 0021, PR #122) are on hold.

## Decision

**What is where**

- Database: wallets and manual positions, in the JSON format of the settings, **readable**. Rejected: encrypted by the
  browser, as the server must read it for those features.
- Browser only: the secret id and the exchange API keys. The route refuses a body with `apiKeys`, and logs nothing of a
  request.
- The browser keeps its local copy, and the app still reads and writes only that one. A sync behind it
  (`src/lib/portfolioSync.ts`) talks to the server, so the app works the same with the database down or absent.

**The id**

- 256 random bits (`crypto.getRandomValues`), made at the first sync of a portfolio with something in it. Whoever has it
  has the portfolio. Sent in the `x-mallow-portfolio-id` header, never in a URL or a log; the database keeps its SHA-256.
- In local storage next to the settings, not in them: it is not in an export. No screen shows or mentions it.

**Route** `GET` and `PUT /api/portfolio`, one table `portfolios` (migration 2). An empty portfolio deletes the row.
Sizes are limited (`limits.ts`), requests are rate limited per IP, with a stricter budget for those that add a row.

**Which copy wins**

- Each row has a version. A write names the one it replaces; from an older one it is refused (409).
- The browser writes its copy when it differs from what it last synced. Tabs share local storage, so that copy is the
  latest of this browser: after a refusal it is written over the server's version.
- Otherwise, on page load, the server's copy is read. It replaces the local one only if it is newer or the local one is
  gone. "Nothing saved" from the server, or a failed read, never does: the local copy is sent again.
- Rejected: the server as the only copy (no Dashboard with the database down); a date instead of a version (clocks).
- The same settings in two browsers are two rows. No duplicate search (owner's decision).

**Flag** `FEATURE_REMOTE_SETTINGS`, on by default. Off: the route answers 404 and the app uses local storage only. A
site without `DATABASE_URL` behaves the same in the page, and says nothing is saved on the server.

## Accounts later

An account can take over a saved portfolio: at sign-in the browser sends its id once, and the server attaches the row
found by its hash to the account (a new `account_id` column). The row is then reached through the session and the id
dropped. Several browsers will then write the same data: "the local copy wins after a refusal" must be replaced by a
merge or a question to the user.

## Consequences

- The server holds wallet addresses and manual positions, which anyone with access to the database can read.
- No backup. A lost database gets each portfolio again on its browser's next visit. Features that run while mallow is
  closed will need one.
- A browser that loses its storage loses its id: the row stays, unreachable. No expiry yet.
- While the flag is off, the server's rows are kept as they were; browsers send their changes when it is back on.
- A newer server copy replaces the local one, so a field added to a manual position must also be added to
  `src/lib/portfolio.ts`, or it is not saved.
