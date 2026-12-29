# ADR 0020: basic usage numbers, with a few counters of our own

- Status: **Accepted** (Neozaru, merged in #121, 2026-12-29)
- Date: 2026-12-29
- Scope: issue #118. No new dependency.
- Added when it was built (Neozaru, on #118): the counters are on only when `PRIVACY_CONTACT`, the contact shown on
  `/privacy`, is set as well as `STATS_FILE`. The page names the project, no person.

**In plain words**

1. We want rough numbers: how many people use mallow, how many come back, how many wallets they look at.
2. Recommended: a few counters of our own. The browser says "one more of X", X from a fixed list; the server adds 1.
3. No address, balance, email, exchange name or page address is sent. No cookie, no visitor ID, no new service.
4. No consent banner needed in our reading of the CNIL rules; a short privacy page with "Don't count me" is.
5. One code PR, one server command, no DNS, no password. The [questions](#questions-for-neozaru) have recommendations.

## 1. The numbers

"Visitor" means a browser: one person on a phone and a laptop counts twice.

| # | Number | Own counters | GoatCounter | Umami | Matomo |
|---|---|---|---|---|---|
| 1 | Visitors per day and per month | yes | per day; no monthly uniques ([8 h sessions](https://www.goatcounter.com/help/sessions)) | yes | yes |
| 2 | Visitors who come back | yes | only as an event we send | within a month ([retention](https://docs.umami.is/docs/retention), [monthly salt](https://docs.umami.is/docs/metric-definitions)) | with its cookie; [poor without](https://matomo.org/faq/general/faq_156/) |
| 3 | Dashboards opened with at least one wallet | yes | as an event we send | as an event | as an event |
| 4 | Wallets per dashboard, as a range | yes | as an event | as an event | as an event |
| 5 | Use of the Stable and Stocks tabs | yes | as an event | as an event | as an event |

## 2. Tool

| | Licence | Latest release seen | Needs | Cookies |
|---|---|---|---|---|
| **Own counters** (recommended) | mallow's code | ours to maintain | one JSON file, no new process | none |
| [GoatCounter](https://github.com/arp242/goatcounter) | [modified EUPL 1.2](https://raw.githubusercontent.com/arp242/goatcounter/master/LICENSE) | [2.7.0, 2025-12-15](https://api.github.com/repos/arp242/goatcounter/releases) | one container, SQLite; no memory figure published | none ([sessions](https://www.goatcounter.com/help/sessions)) |
| [Umami](https://github.com/umami-software/umami) | MIT | [3.5.1, 2026-12-02](https://api.github.com/repos/umami-software/umami/releases) | app + [PostgreSQL 12.14+](https://docs.umami.is/docs/install); no memory figure published | none by default |
| [Matomo](https://github.com/matomo-org/matomo) | GPL v3+ | [6.0.1, 2026-12-16](https://api.github.com/repos/matomo-org/matomo/releases/latest) | PHP + MySQL/MariaDB, [2 CPU and 2 GB RAM](https://matomo.org/faq/on-premise/matomo-requirements/) up to 100,000 page views a month | [by default](https://matomo.org/faq/general/faq_156/), can be turned off |

**Recommendation: own counters.** With any tool, numbers 3 to 5 still need our own code sending events, so a tool
mainly adds number 1, charts, and a service to run. With our own, the server limits what can be recorded, not a
tracker's settings. Price: about one route and one file of code, no charts, and one exception to the "server state is
in memory only" rule of `CLAUDE.md`.

Fallback if you want a web page with charts: **GoatCounter** (one program, SQLite). Its script's
[path, title and referrer](https://www.goatcounter.com/help/js) must then be replaced before anything is sent.

Rejected: Umami (a second database, and it [shows each visitor's pages](https://docs.umami.is/docs/sessions), while
CNIL's tool wants no following of one person); Matomo (needs the most); Plausible CE ([AGPL](https://github.com/plausible/analytics), needs
[ClickHouse and 2 GB RAM](https://github.com/plausible/community-edition)); counting from the web server logs (they
hold page addresses, so wallet addresses).

### How the counters work

- `POST /api/stats` with a body of exactly `{ "event": "<name>" }`. A name outside the list, or any other field: 400.
  Rate limited like the read routes. Answer: 204.
- The names:

| Name | Sent |
|---|---|
| `day-new` or `day-returning` | first app page of the day; returning = this browser was counted on an earlier day |
| `month-visit` | first app page of the month |
| `day-wallets-<range>`, `month-wallets-<range>` | first Dashboard with a wallet of the day, of the month |
| `day-explore-stable`, `day-explore-stocks`, `day-dashboard-stable`, `day-dashboard-stocks` | first use of that tab in the day |
| `address-check` | each time an address is opened without being saved |

  `<range>`: `1`, `2`, `3`, `4-5`, `6-10`, `11+`. Days are UTC, dated by the server.
- To send each only once, the browser keeps in `localStorage`: the date it was first counted, the last day and month,
  and the names already sent. No ID and no address. It starts over 13 months after the first date.
- The server keeps `{ "2026-12-29": { "day-new": 12, ... } }` in the file named by `STATS_FILE` (server env). Unset:
  nothing is stored. Each write replaces the file in one step; a file that can't be read is left alone, never restarted
  from 0.
- Known limits: private windows and cleared storage count as new; blocked storage or JavaScript is not counted;
  anyone can post fake events (the rate limit only bounds it). The numbers are rough.

## 3. Privacy

Never sent to or stored by the counters: wallet addresses, balances, emails, exchange names, page addresses (so not
`/dashboard/<address>`), referrer, IP, User-Agent.

| Guarantee | Test |
|---|---|
| The server accepts only a name from the list and has no free text field | unit: an address, an extra field or an unknown name → 400, file unchanged |
| The file holds only dates, names from the list and whole numbers | unit: after many events, check every key and value |
| The request carries no page address and no cookie: `referrerPolicy: 'no-referrer'`, `credentials: 'omit'`. Without the first, the `Referer` header would hold `/dashboard/<address>` | smoke: open a Dashboard by address and a portfolio, check the body and headers of every `/api/stats` request |
| No third party script | code review; nothing is added to `package.json` |
| Sending can't break the app: no wait, errors ignored | smoke: `/api/stats` fails, the Dashboard still loads |

The server's rate limit holds the visitor's IP in memory for a minute, as on every route.

Two things this plan does **not** change, so that "never stored" is not read too widely:

- The app's server already receives addresses to read balances. The counters never look at those requests.
- The web server's access log probably holds addresses today: Apache's
  [`combined` format](https://httpd.apache.org/docs/2.4/logs.html), used by our staging vhost, records the request line
  (`GET /dashboard/<address>`) and the `Referer`. The prod vhost is not in the repo, so I could not check it
  (question 6).

## 4. Consent

**Yes, it can run without a cookie banner**, in our reading; this is not legal advice. Reading or writing
`localStorage` is a tracker like a cookie, and
[needs consent unless exempt](https://www.cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies/lignes-directrices-modificatives-et-recommandation).
CNIL's page on the audience measurement exemption:
<https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience> (2025-07-04), with its
[self-assessment tool](https://www.cnil.fr/sites/default/files/2025-07/outil_d_auto-evaluation_mesure_d_audience.pdf).

| CNIL condition | Here |
|---|---|
| Only to measure the audience, for the publisher alone; no marketing | yes |
| Minimal data, at most three kinds of event (page presence, use of a feature, timings) | two kinds: presence and use; no browser or device data |
| No cross-referencing, no non-anonymous data given to third parties | nothing to cross, nothing given |
| No tracking across sites or apps; no import of customer or campaign IDs | no ID at all |
| Only anonymous statistics; no filter can isolate someone; no following one person | one number per name and day, names can't be combined |
| Counts shown rounded to ten, **or** an analysis showing they are anonymous | exact counts; the row above is that analysis (question 5) |
| A way to object, as a button or link in the privacy policy, remembered over time | "Don't count me" on a new `/privacy` page, kept in `localStorage` |
| Processor terms (contract, no pooling, no reuse, a contact) | no analytics provider: our code, our server |

CNIL also [recommends](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience) telling users (the
privacy page), trackers of at most 13 months not renewed by new visits, data kept at most 25 months. All three are in
this plan. If the counters ever serve another purpose or get an ID, redo this section.

## 5. Unique wallets

**Not exactly, without storing something made from the address.** Addresses are public on chain: anyone can hash them
all and compare, so a stored hash is as good as the address. A secret key only protects it from who lacks the key.
A counting sketch (HyperLogLog) stores less, but is still built from each address, can leak whether one was seen, and
is more code.

**Good enough: wallets per dashboard, per month.** From `month-wallets-<range>`: how many dashboards hold 1, 2, 3...
wallets, and "at least N wallets", N = each count times the low end of its range. Made-up example: 40 × 1 + 10 × 2 +
5 × 4 → 55 dashboards, at least 80 wallets. A wallet saved in two browsers counts twice. The range is the one at the
first visit of the month. Addresses only checked, not saved, are counted as views (`address-check`), not as wallets.

## 6. Hosting

- **Where:** inside the prod app container, on the current server. The file is on a Docker volume, so that it survives
  the updates.
- **Who sees the numbers:** who has SSH access. A script in `deploy/` prints the last 30 days and 12 months.
- **Kept:** 25 months; older days are dropped at the next write.
- **Backups:** none automatic. A weekly `docker cp` of one small file (cron line in `deploy/README.md`). Losing it only
  loses past numbers.
- **When it is down** (full disk, bad file): nothing happens to the app; events are lost.
- **Not counted:** staging, PR previews, E2E, CI and local runs: only the `prod` service sets `STATS_FILE`.
- **Accounts plan (#117):** if it adds a database, the counters can move to a table there, never linked to an account;
  this plan does not wait for it.

## 7. Steps

First version, one PR (`Fixes #118`):

- `POST /api/stats` and its storage; the browser side; calls on Explore, Dashboard and Swap.
- `/privacy` page with "Don't count me", linked from the menus, and its screenshot.
- `deploy/compose.yaml` (volume and `STATS_FILE` on `prod` only), the print script, `deploy/README.md`,
  `.env.example`.
- `CLAUDE.md`: this route and its one file, as an exception to "server state is in memory only".
- The tests of section 3, and one for "once a day, once a month".

By hand, once: copy the new `deploy/compose.yaml` to `/opt/mallow`, run `sudo docker compose --profile prod up -d`,
then promote to prod as usual. No DNS, no password.

Out: session replay, heatmaps, ads, funnels, A/B tests, charts.

## Questions for Neozaru

Merging accepts the recommendations; edit this file to change one.

1. **Own counters, or GoatCounter for a web page with charts?** Recommend **own counters**. GoatCounter would add a
   container, a DNS name and a password.
2. **Numbers over SSH, or a password page?** Recommend **SSH**: nothing new exposed.
3. **Count the landing page (`mallow.money/`) too?** Recommend **not yet**: the question is who uses the app.
4. **What name and contact go on the privacy page?** The GDPR
   [asks for both](https://www.cnil.fr/fr/reglement-europeen-protection-donnees/chapitre3#Article13). Recommend the
   project name and a dedicated alias (`privacy@mallow.money`, to create), not a personal address.
5. **Exact counts, or rounded to ten?** Recommend **exact**: with little traffic, rounding hides most of it.
6. **Do prod's Apache logs keep addresses, and for how long?** Recommend checking, and a separate issue to cut the
   address out of the logs or keep them a few days.
