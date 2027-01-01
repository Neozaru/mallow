# E2E tests

They open the real app (production build) in a browser. Everything runs on your machine, headless or with a visible
browser; only opening the GitHub issues needs GitHub Actions. Reasons: `docs/decisions/0012-e2e-tests.md`.

## Run them locally

```bash
yarn playwright install chromium webkit   # once
yarn build                         # after each code change
yarn test:e2e:smoke                # about 30 s, no network
yarn test:e2e:nightly              # 1 to 3 min, live data
```

| To | Do |
|---|---|
| Watch the browser | add `--headed` (one at a time: `--headed --workers=1`) |
| Step through a test | add `--ui` or `--debug` |
| Run one test, one screen size | `yarn playwright test -c e2e --project=smoke-desktop --grep Explore` |
| Test `yarn dev` instead of the build | `E2E_BASE_URL=http://localhost:3000 yarn test:e2e:smoke` (slower: open the pages once first) |
| See the screenshots of a failure | `yarn playwright show-report e2e-results/report` |
| Let Claude explore the app | `yarn e2e:explore` (add `--headed` to watch); needs `claude` (logged in) and `jq` |

The tests start the app on port 3100, on port 3102 a second one of the same build with the feature flags off
(`FEATURE_STOCKS=off`, `FEATURE_REMOTE_SETTINGS=off`), and on port 3103 a third one with a database that nothing answers
for, for the saved portfolio (ADR 0024; `OPPORTUNITIES_REFRESH=off` keeps it from reading the sources). With
`E2E_BASE_URL` the tests of those two are skipped. With `ALCHEMY_API_KEY` in `.env.local` the app
uses it in the nightly tests; without it, public RPCs. The API allows 120
adapter requests a minute per visitor: start your own server with `TRUST_PROXY=1` so that each nightly test counts as one
visitor, or a page can stay on "Loading...".

## What is checked

- **Smoke** (`e2e/smoke.spec.ts`; every PR, job `smoke (browser)`): each page loads on desktop and phone, amounts,
  totals and APYs are those computed from recorded data, sorting, filters, currencies, API routes refuse bad input.
  No secret and no network, so a failure is a real one. The tests of the bottom bar also run in WebKit, with an iPhone
  profile (project `smoke-iphone`).
- **Nightly** (`e2e/nightly.spec.ts`; `e2e-nightly.yml`, 04:07 Paris): each wallet's amounts in the portfolio against a direct
  `balanceOf` read, plausible APYs, no `NaN`, no page wider than the screen. Each check that fails is tried again. A
  source that is down (our route answers 502, or nothing within 90 s) skips the checks that need it, and every check of a
  page it keeps on "Loading...": protocol-watch reports it. A position `/api/balances` could not read (`failure`, RPC
  down) skips the check instead of counting as missing.
- **Exploration** (off by default): Claude (Haiku, at most 40 turns, 10 minutes) uses the app with a browser and
  nothing else. A script replays each bug it reports twice in fresh browsers (`e2e/replay.spec.ts`) and drops those
  that don't come back. Start it with `yarn e2e:explore`, or Actions → e2e-nightly → Run workflow with "explore"
  ticked. It uses the Claude subscription (`CLAUDE_CODE_OAUTH_TOKEN`, or your logged-in CLI), never an API key.
  Smoke and nightly checks never call Claude.

## Nightly issues

`scripts/agent/e2e-issues.sh` opens at most 3 `agent:triage` issues a night, worst first, with a screenshot. Nothing gets
fixed until you add `agent:fix`. Dedupe is by the fingerprint `e2e-nightly:<key>`: open or closed as *not planned* →
skipped; closed as completed → new issue that links it.

- Screenshots are on the branch `e2e-screenshots`, never merged. To free the space, delete the branch: old issues and
  PRs lose their images.
- Everything found, skipped or over the limit is in the run summary; the report is a run artifact.
- Kill switch: repo variable `AGENT_E2E_DISABLED` = `true`.

## Before/after screenshots on PRs

```bash
yarn playwright install chromium   # once
yarn e2e:shots                     # against origin/main; or: yarn e2e:shots <branch or commit>
```

It builds the base and your checkout, opens the pages listed in `e2e/shots.spec.ts` of both on your checkout's
recorded data, desktop and phone, and keeps only what differs, in `e2e-results/shots/changed/`. No network, no
Claude. Colors closer than 2 % count as equal (anti-aliasing isn't the same on every render).

**What is compared** (`e2e/support/compare-shots.ts`):

- A page, without the menu (Sidebar on desktop, BottomBar on phone): a pair only when its own content changed.
- The menu, apart: when it changed, one `menu` pair per device, taken from the first page of the list where it differs.
- A shot with a dialog open (`role="dialog"`): the dialog and its backdrop, not the page behind.

**What the images show:** one screen (1280 × 900, or 412 × 839 on phone), menu included, the same area before and after:
the top of the page, or around the first change when it is further down. When something else differs below that screen,
the comment says so; a page that gets longer or shorter differs down to its end. Transparent: the page ends there.

The menu is found by its class names (`sidebarContainer`, `bottomBarContainer`), which the base build has too. Rename
them and update `MENU` in `e2e/shots.spec.ts`; a menu that isn't found counts as part of every page.

**On GitHub** (`pr-ui-screenshots.yml`): on PRs from `agent/*` branches of this repo that change `src/`, `public/` or
the app's config, one comment shows the pairs, updated on each push. Nothing differs: no comment. The job `shots` runs
the PR's code with a read-only token and no secret; `publish` runs only the script of `main`
(`ui-shots-comment.sh`), which takes small PNG files with a plain name, pushes them to `e2e-screenshots` and comments.
It uses `GITHUB_TOKEN`, not the App.

**Add a shot** for what only shows after a click (a dialog, a warning): one line in `shots` in `e2e/shots.spec.ts`, with
`open` to get there. On the base, which may not have it, the page is photographed as it is.

## Test wallets

`e2e/wallets.json`: public contracts (treasuries, vaults, pools) unrelated to mallow or its users, each with a link to
the source of its address. **Never add a personal address.** They hold a position of every adapter but four:

- `metamask-money` (holders are personal accounts): its pool is checked in Explore, not a position.
- `aave-app` (same): only that its route answers. It has no pool in Explore (ADR 0009).
- `spiko` (no holder added yet): its pools are checked in Explore, not a position.
- `superstate` (no holder added yet: no `read` kind values a share by its NAV): its pool is checked in Explore, not a position.

To replace one that emptied, or cover a new adapter: open the position's token on the chain's explorer, "Holders" tab, and
pick a holder with a public name tag, a contract if possible. Add it with its source, then record again.

`e2e/solana-wallets.json`: the same for Solana, with the stablecoins held as is. The one there (JupUSD's custodian) has no
Kamino or Jupiter position, and no holder of one with a public name was found: their pools are checked in Explore, their
rows with made-up positions in the smoke test, and the Kamino mapping by unit tests.

`e2e/stock-wallets.json`: Raydium pools on Solana and Aerodrome pools on Base that hold a tokenized stock (ADR 0017,
0019), and the wbCOIN vault and a wbCOIN pool for Backed's bTokens, for the Stocks tab. `yarn e2e:record` fails when one
holds none any more: take another pool from the token's DexScreener list.

## Recorded data

`e2e/fixtures/recorded.json` is what the adapters, the balance routes and the outside APIs really answered. Record it again
with `yarn e2e:record` (10 s, live) when an adapter is added, its fields change or a
wallet does, and commit it. The smoke job warns on the PR about an adapter that isn't recorded. The browser's
clock is set to the recording date.
