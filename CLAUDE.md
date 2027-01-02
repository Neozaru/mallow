# mallow — project rules for agents

mallow.money tracks stablecoin / DeFi yield opportunities and positions (Explore + Dashboard).
The repo folder is `stabledancer` (old name): don't rename anything.

## Hard rules

- **Read-only.** No private keys, no signing, no transactions, no money movement. Adapters only read
  public APIs and call `view` functions. Never touch the swap/zap write paths (`useSwap*`,
  `useApproveSwap`, `useWriteContract*`, `mallowManager` / `mallowBridgeHandler` ABIs).
- **Server-side reads via Next API routes.** Adapters run in `src/pages/api/adapters/[id].ts` and every chain
  read (balances, allowance, swap quote, tx receipt) goes through a route in `src/pages/api/*`
  (ADR 0003). The browser makes **no RPC call**: ESLint forbids `useReadContract(s)`, `useBalance`,
  `usePublicClient`, `useWaitForTransactionReceipt`, `getPublicClient` outside `src/pages/api` and `src/adapters`.
  Routes validate their inputs; **no generic RPC proxy**. Still no NestJS, no separate
  backend service, no external cache or job. One database, PostgreSQL (ADR 0022): optional (`DATABASE_URL`, server-only; the app
  must work without it or with it down), reached only through `src/lib/server/db` with numbered migrations. It keeps the
  last good result of each adapter, refreshed by the app itself about every hour, and the saved portfolios (ADR 0024,
  `/api/portfolio`: wallets and manual positions, **never the exchange API keys**, by the hash of a secret id that is
  never shown, put in a URL or logged). Anything else in it needs an ADR. The rest of the server state is in-memory: an adapter-result cache (10 min without a database), a
  balances cache (60 s), a tokenized stock list cache (6 h), saved stock prices (fresh 60 s, then served while read
  again, up to 1 h, ADR 0026), Explore's stock 24h volumes (ADR 0027: every listed token's, read by the app about every hour, kept up to 3 h) and CoinGecko's backup stock prices (ADR 0026: memory only, never the database; with
  `COINGECKO_API_KEY` refreshed by the app about every 5 minutes) built on
  `lru-cache`, and a per-IP rate limit on the read routes built on `rate-limiter-flexible` (no hand-rolled
  Maps/counters). Their limits live in `src/lib/server/limits.ts`;
  `await rateLimited(req, res, route, weight)` (`src/lib/server/rateLimit.ts`): **every new read route must
  call it**. Client IP = socket address (`x-forwarded-for` only when env `TRUST_PROXY` is set). `force=1`
  bypasses the caches (stricter limit).
- **Solana** (ADR 0016): `chainId` is `'solana'` and addresses are `SolanaAddress` (made only by `src/lib/solana.ts`),
  **case-sensitive**: never lowercase one. No Solana library. Chain reads are fixed, read-only JSON-RPC calls, server
  side (`getSolanaRpcUrls`). Protocol adapter for Solana: its id in `SolanaAdapterId`, an explicit list of mints, and
  the contract test checks every mint's decimals. Stablecoins known only there: `solanaOnlyStablecoins`.
- **Tokenized stocks** (ADR 0017, `POST /api/stocks`; ADR 0018 for Explore: `GET /api/stocks/list`,
  `POST /api/stocks/prices`, at most 10 listed tokens; ADR 0019 for Coinbase on Base, in both): a token is
  a stock only if its address is in the issuer's own list, never by name or symbol. Amounts are shown in shares.
  xStocks: the RPC's `uiAmount` (multiplier included), so the price is **per share**, never a DEX pool's (per raw
  token). Coinbase: shares = `balanceOf × uiMultiplier() / 1e18`, and its sources price **per token**, so
  value = **tokens** × price (`valueHolding`, `src/lib/stocks.ts`): never count the multiplier twice. A stock without
  its own price or 24h change takes CoinGecko's (ADR 0026, `src/lib/server/stockBackup.ts`): **per share**, by ticker
  and name, marked `*`. A missing price or failed read is reported, never `0`. Explore's Volume is that token's on its
  chain (`src/lib/server/stockVolumes.ts`), never the share's; unknown is `—`, never `$0`. Their sources are checked by
  `yarn test:adapters`.
- **No secrets in the repo.** The only RPC env var is `ALCHEMY_API_KEY` (server-only, read with
  `process.env`; never `NEXT_PUBLIC_*`, which is sent to every visitor). `COINGECKO_API_KEY` (optional, ADR 0026) is
  server-only too: sent as a header, never to the browser or the logs. See `.env.example`. Exchange API
  keys live in the user's browser only.
- **No new dependency** without a reason written in an ADR (`docs/decisions/`).
- **Temporary things are listed:** a PR that adds a feature flag or keeps old code adds a line to `docs/cleanup.md`.
- **Log every decision** (ADR 0007): architecture → numbered ADR in `docs/decisions/`, written and merged
  before the code; new adapter → `docs/protocols/<id>.md`; any other real choice → a `## Decisions` section
  in the PR and `Decision: <what>. Why: <reason>. Rejected: <alternative>.` lines in the commit body.
  Every contract address and API URL added gets a source link (record + PR).
- **Never merge, never push to `main`.** Work on a branch, open a PR, the owner reviews.
  PRs are opened by the `mallow-agent` GitHub App, never under the owner's identity.
- **Agent behaviour lives in `scripts/agent/`** (models, tools, prompts, logic), not in `.github/workflows/`. Don't
  add logic or settings to a workflow file (ADR 0008). mallow-agent changes a workflow only when the issue or
  trigger comment needs it: actions pinned by SHA, minimal permissions, changed triggers, secrets and permissions
  named in the PR or reply. Off switch: `workflowChanges` in `scripts/agent/config.json` (ADR 0014).
- **Changelog and screenshots** (ADR 0015): every mallow-agent PR has one line in `changelog/issue-<n>.md`, in plain
  words for someone who uses the app (`changelog/README.md`). A workflow comments before/after screenshots of the pages
  in `e2e/shots.spec.ts`: a change that shows only in a dialog or a warning adds its shot there.
- When unsure what a number means (APY? APR? USD or token amount?), **ask neozaru**; don't guess.
- Don't touch uncommitted changes you didn't make (e.g. work in progress in `src/lib/getKrakenBalances.ts`).
- Exchanges (Binance, Coinbase, Kraken, Bitstamp) are out of scope of the adapter interface for now.

## Commands

Yarn 4 is the package manager, through Corepack (`corepack enable`; version pinned by `packageManager` in
`package.json`, `nodeLinker: node-modules` in `.yarnrc.yml`). Install with `yarn install` (CI and Docker:
`yarn install --immutable`). Commit `yarn.lock`, and no other lockfile.

| Command | What |
|---|---|
| `yarn test:adapters` | Live contract test of every protocol adapter + per-adapter report (`adapter-report.json`) |
| `yarn discover:protocols` | DefiLlama stablecoin protocols not covered by an adapter → shortlist for the weekly Claude pick (`discovery-shortlist.json`) |
| `yarn test:unit` | Unit tests (no network): server cache, balances cache, rate limit, saved opportunities (those needing PostgreSQL run when `TEST_DATABASE_URL` is set, as in CI) |
| `yarn test:agent` | Offline tests of the agent scripts (`scripts/agent/`) |
| `yarn test:e2e:smoke` | Browser tests on recorded data, after `yarn build` (`--headed` to watch). Run it after a UI change: `docs/agent/e2e.md` |
| `yarn test:e2e:nightly` | Browser tests on live data, after `yarn build` |
| `yarn e2e:record` | Records the smoke tests' data again (needed when an adapter's fields change) |
| `yarn e2e:shots [<base>]` | Before/after screenshots of the pages that differ from `<base>` (default `origin/main`), on recorded data |
| `yarn changelog` | The changelog lines of `changelog/`, newest first |
| `yarn check:all` | Everything CI blocks on: lint, types, unit and agent tests, build |
| `yarn tsc --noEmit -p .` | Type check |
| `yarn lint` | ESLint |
| `yarn build` | Next.js production build (also type checks + lints) |
| `yarn dev` | Dev server |

`yarn test:adapters` hits real endpoints, through the same server context as the API routes
(`src/adapters/context/server.ts`), with `ALCHEMY_API_KEY` from `.env.local` (unset: public RPCs, tried in turn).
`yarn check:rpc` calls `eth_chainId` on every chain through the Alchemy helper (needs the key).
Exit code ≠ 0 if any adapter is broken.
Report categories: `pass`, `endpoint_gone`, `schema_changed`, `wrong_data`, `inconclusive`
(timeouts, rate limits, RPC unreachable; doesn't fail the run, and is listed as NOT TESTED).

## Protocol adapters

Design: `docs/decisions/0001-adapter-interface.md`. Each new adapter also gets a mini record
`docs/protocols/<id>.md` (format: `docs/protocols/README.md`). How-to: `.claude/skills/protocol-adapter/SKILL.md`.

- One adapter per protocol in `src/adapters/<id>/index.ts`, registered in `src/adapters/registry.ts`,
  typed by `ProtocolAdapter` in `src/adapters/types.ts`.
- Adapters are plain async functions. They must not import React, wagmi hooks, `next`, `localStorage`
  or `@/wagmiconfig`. They use only `ctx.fetchJson`, `ctx.getClient(chainId)` and `ctx.deps`.
- UI hooks (`src/hooks/use*Opportunities.ts`) are thin wrappers around `useAdapterOpportunities(id)`.
  Components don't change when an adapter changes.

### Units and conventions (enforced by the contract test)

| Field | Convention |
|---|---|
| `apy` | Decimal fraction, **compounded APY**: `0.05` = 5 %. Convert APR with `aprToApy` / `rayAprToApy` (`src/adapters/units.ts`). Never percent. |
| `rateToPrincipal` | Float: underlying per **1 whole** pool token. `1` for rebasing tokens (aTokens). |
| `poolTokenDecimals` | Decimals to format a raw `balanceOf(poolTokenAddress)` with, so `formatUnits(balance, poolTokenDecimals) × rateToPrincipal` = underlying. From the source or a `decimals()` read, **never guessed from the symbol**. |
| Raw amounts | `bigint` base units. Human amounts are `number`, only via `formatUnits(x, explicitDecimals)`. |
| `id` | Unique and **stable** (ids appear in swap URLs). Don't change an existing adapter's ids. |
| `platform` | Equals `adapter.protocol`. |
| `risk` | Never set by adapters (applied from `mallow.config` by the hook). |
| Errors | Throw (`AdapterError` / `assertShape`) when the main source fails; never return a silent `[]`. Per-chain failures go to `partialFailures` (`perChain` helper). |

### Known broken

Run `yarn test:adapters` for the live status. At step 1: `morpho` (`schema_changed`, GraphQL field `id` removed).
