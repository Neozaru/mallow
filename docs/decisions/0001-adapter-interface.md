# ADR 0001: Common protocol adapter interface and contract tests

- Status: **Accepted** (reviewed by neozaru, 2026-12-14)
- Date: 2026-12-14
- Scope: step 1 of the autonomy roadmap (foundation). Read-only data only.

## Context

### Repo map

| Item | Finding |
|---|---|
| Framework | Next.js 15 (app router for pages, `src/pages/api/*` for API routes), React 18, TypeScript (`strict`, but `noImplicitAny: false`) |
| Data | TanStack Query 5, wagmi 2 + viem 2, ethers 5 (Aave helper only), axios, graphql-request |
| Package manager | **npm** (`Dockerfile` runs `npm ci`). A `yarn.lock` also exists; both lockfiles are left as they are for now. |
| Tests | None before this ADR. CI (`.github/workflows/docker-build.yml`) only builds the image. |
| Env | `.env.local` holds `ALCHEMY_API_KEY` (server-only, see ADR 0003; it was one `NEXT_PUBLIC_<CHAIN>_URL` per chain) + WalletConnect id. See `.env.example`. Exchange API keys live in the browser (`localStorage`), not in env. |
| Server | Next API routes. Exchanges: `[...endpoint]` CORS passthroughs. `/api/defi/pendle/assets` does fan-out and filtering, `/api/defi/sky/overall` caches (no CORS upstream). Both stay as they are. |

### Data flow before this ADR

```
per-protocol hook (useXOpportunities)            ← REST / GraphQL / wagmi reads, inside React
   └─ createOpportunity()                          adds risk from mallow.config
useOpportunities()  → Explore page / swap picker  concatenates 6 hooks
per-protocol balance hook (useXBalances)          ← generic ERC20 balanceOf on opportunity.poolTokenAddress
   └─ (4 special cases: Beefy, Morpho, sDAI, SSR)
useOnChainBalances() + useExchangeBalances() + manual positions
   └─ useAllBalances() adds currency + balanceUsd → Dashboard
```

Every integration was a React hook, so none of them could run outside the browser. That was the main obstacle to contract tests.

### Integration inventory (checked 2026-12-14, read-only)

| # | Name (platform) | Chains | Source | Status at audit |
|---|---|---|---|---|
| 1 | Aave v3 supply (`aave`) | 14 chains in `marketsPerChain` | Contract read: `UiPoolDataProvider.getReservesHumanized` (ethers) + `POOL()` | Works |
| 2 | Aave Umbrella staking (`aave`) | mainnet | Contract read: `DataAggregationHelper.getTokensAggregatedData` | Works |
| 3 | Morpho vaults (`morpho`) | 1, 10, 42161, 8453, 137, 130 | GraphQL `blue-api.morpho.org` | **Broken**: `Cannot query field "id" on type "Vault"`. The error was swallowed, so Morpho silently disappeared from Explore and Dashboard. |
| 4 | Beefy (`beefy`) | 16 chains | REST `api.beefy.finance` | Works. Beefy names Avalanche `avax` and the map expects `avalanche`, so Avalanche vaults are dropped (not fixed in step 1). |
| 5 | Sky Savings Rate / sUSDS (`ssr`) | mainnet, base | REST `info-sky.blockanalitica.com` via `/api/defi/sky/overall` | Works. Balances-only, not listed in Explore. |
| 6 | sDAI on Gnosis (`dsr`) | gnosis | Contract read + SSR APY | Works, but the APY was wrong in one code path (see "sDAI APY fix"). |
| 7 | Pendle PT (`pendle`) | 9 chains | REST `api-v2.pendle.finance` via `/api/defi/pendle/assets` | Degraded: 0 **active** stablecoin markets match the name filter; only expired ones (APY 0). |
| 8 | Spot wallet (`spot`) | 9 chains | ERC20 `balanceOf` | Works. Not a protocol, so it stays outside the adapter interface. |
| 9–12 | Binance, Coinbase, Kraken, Bitstamp | n/a | Signed REST via proxy | Unknown (need user keys). **Out of scope for step 1.** |

### Inconsistencies found

1. **`rateToPrincipal` had three units.** It was a float for Aave, Umbrella, sDAI and Pendle, a 1e18-scaled bigint for Beefy, and a 1e6-scaled bigint for Morpho. Morpho balances divided by a hardcoded 1e12, which is correct only for 6-decimal assets: MetaMorpho shares are always 18 decimals, so DAI/USDS vaults were off by 1e12.
2. **Decimals were guessed from the symbol** (`getTokenDecimals`). Nothing stated the decimals of the token the user actually holds.
3. **APY vs APR.**
   - Aave converts its ray APR correctly.
   - Umbrella adds an emission APR to a supply APY.
   - The exchanges are out of scope here (Binance's "APY" is really an APR, Kraken's are hardcoded).
4. **sDAI on Gnosis APY.** `ratio × SSR APY` in one path, raw SSR APY in another.
5. **`balanceUnderlying` sometimes holds a USD value** (SSR, Coinbase) instead of a token amount.
6. **Error handling varied.**
   - Some adapters swallowed errors and returned `[]`.
   - Beefy stayed in loading state forever after an error, which blocked the Explore page.
   - Aave used `Promise.all` across chains, so one bad RPC hid every Aave chain.
7. **Hidden dependencies between adapters:** Aave → SSR + sDAI, Umbrella → Aave, Pendle → Umbrella, sDAI → SSR.
8. **Naming.** `platform: 'dsr'` is used for an SSR-backed product, and IDs follow four different schemes.

## Decision

### 1. Adapter = pure async function, hooks become thin wrappers

Each protocol's fetch + mapping logic lives in `src/adapters/<id>/index.ts`. Adapter code must not import React, wagmi hooks, `next`, `localStorage` or the wagmi config. **Everything still runs in the browser exactly as before.** Node runs the same functions only under the test runner. No back-end or API-route changes.

Existing hooks (`useAaveOpportunities`, …) keep their name and `{ data, isLoading }` return value and call the adapter through `useAdapterOpportunities(id)`, a TanStack `useQuery`. Components are unchanged.

```ts
// src/adapters/types.ts (abridged; the file is the source of truth)
export interface AdapterContext {
  chainIds: number[]                                  // enabled chains
  getClient(chainId: number): PublicClient            // viem, read-only. Browser: wagmi's client. Tests: http(RPC env)
  fetchJson<T>(url: string, init?: FetchJsonInit): Promise<T>   // throws a classified AdapterError
  deps: Partial<Record<AdapterId, Opportunity[]>>     // outputs of dependsOn adapters (missing if they failed)
}

export interface ProtocolAdapter {
  id: AdapterId
  protocol: Protocol
  sources: string[]                  // endpoints/contracts, shown in the report
  dependsOn?: AdapterId[]
  listed?: boolean                   // false → not shown in Explore (sky-ssr)
  staleTimeMs?: number               // preserves each hook's previous refresh cadence
  expect?: { minOpportunities?: number }
  fetchOpportunities(ctx: AdapterContext): Promise<AdapterResult>
}

export type Opportunity = Omit<YieldOpportunityOnChain, 'risk' | 'rateToPrincipal' | 'poolTokenDecimals'> & {
  rateToPrincipal: number
  poolTokenDecimals: number
}
```

**Deviation from the proposal, to keep changes minimal.** The normalized `Opportunity` keeps the existing field names (`platform`, `metadata.link`) and **the existing ids**, because ids appear in swap URLs (`/swap?from=<id>`). So there's no mapping layer. The id rule is "unique and stable", not a new format.

Conventions (also in `CLAUDE.md`):

- **`apy`**: decimal fraction, compounded yearly: `0.05` = 5 %. Adapters convert APR → APY themselves (`aprToApy` in `src/adapters/units.ts`).
- **Raw amounts**: `bigint` in base units. Human amounts are `number`, obtained only via `formatUnits(x, decimals)` with **explicit** decimals.
- **`rateToPrincipal`**: float, underlying per 1 whole pool token (`1` for rebasing tokens). Beefy is `ppfs / 1e18`. Morpho is `sharePriceNumber`.
- **`poolTokenDecimals`**: required. The decimals to format a raw `balanceOf(poolTokenAddress)` with, so that `formatUnits(balance, poolTokenDecimals) × rateToPrincipal` = underlying amount. Equals `decimals()` for almost every token, and comes from the source or a `decimals()` read, never from the symbol. Exception found during migration: **Beefy** mints shares in the want token's base units while `decimals()` returns 18, so Beefy uses the want decimals and opts out of the on-chain decimals check.
- **Risk** is applied by `useAdapterOpportunities` (via `createOpportunity`), never by the adapter.
- **Errors**: an adapter **throws** an `AdapterError` when its main source fails, and never returns a silent `[]`. A per-chain failure goes into `partialFailures`. The hook logs it and returns `{ data: [], isLoading: false, error }`, so a broken adapter never blocks the page.

`src/adapters/registry.ts` lists the adapters. `src/adapters/run.ts` resolves `dependsOn`. In the browser, dependencies come from the same TanStack query cache, so each source is fetched once. If a dependency fails, the dependent adapter sees it as missing and applies the fallbacks it had before.

**Positions are mostly unchanged in step 1.** Balance hooks keep their logic but read opportunities from the adapters. The Morpho balance hook was adapted to the new `rateToPrincipal` unit, which also fixes the 18-decimal bug. Unifying the four special-case balance hooks is future work.

### 2. Contract tests

**Runner: Vitest, one dev dependency, test runner only.** It runs TypeScript + ESM + the `@/` alias with a short config. The zero-dependency alternative (`node --test`) can't resolve `@/` or extensionless imports without a custom loader. `.env.local` is read with Node's built-in `process.loadEnvFile`, so no `dotenv`.

Tests are **live only**: real endpoints and the RPC URLs from env. A single generic suite (`src/adapters/contract.test.ts`) runs every registered adapter against:

| Check | Rule |
|---|---|
| Error behaviour | Resolves, or rejects with an `AdapterError`. 60 s timeout. |
| Count | `opportunities.length >= expect.minOpportunities` (default 1) |
| Shape | Required fields with the right types. `id` unique. `platform === adapter.protocol`. `type === 'onchain'`. `chainId ∈ ctx.chainIds`. Addresses match `^0x[0-9a-fA-F]{40}$`. `metadata.link` is https. |
| Symbol | Stablecoin per `constants/stablecoins` (prefixes such as `stka`/`pt` stripped) |
| APY | Finite and in `[0, 1]`. Above 0.5 → warning. |
| rateToPrincipal | Finite and in `[0.001, 1000]` (catches 1e6/1e12/1e18 scale bugs). Outside `[0.5, 5]` → warning, because real share prices can be unusual (Beefy `sky-usds-spk` is at 9 USDS/share on-chain). |
| Decimals | `poolTokenDecimals ∈ {6, 8, 18}`. A sample (≤ 3 per adapter) is cross-checked with an on-chain `decimals()` read, unless the adapter sets `expect.poolTokenDecimalsMatchesOnChain: false` with a reason (Beefy only). |
| Expiry | If set, it's a valid Date |
| Partial failures | Allowed, but listed in the report |

**Report categories** (from `AdapterError.kind`, set by the context wrappers, so adapters don't classify anything):

| Category | Trigger |
|---|---|
| `pass` | All checks OK |
| `endpoint_gone` | HTTP 404/410, a redirect off the API, DNS failure, contract without code |
| `schema_changed` | GraphQL validation errors, or a response missing fields the adapter reads (`assertShape`) |
| `wrong_data` | Fetch OK, but a contract check fails |
| `inconclusive` | Timeout, 429, 5xx, RPC/network flakiness. Retried once; doesn't fail the run. |

**Command:** `npm run test:adapters` prints one line per adapter and writes `adapter-report.json` (git-ignored) for step 2. It exits non-zero if any adapter is `endpoint_gone`, `schema_changed` or `wrong_data`.

### 3. Broken adapters

Broken adapters are migrated **as is**: their test fails with the right category, and they're listed below. No fixes in this step, except the sDAI APY bug, which was explicitly requested.

### 4. Migration order (one commit per adapter)

Foundation, then: Beefy → Sky SSR → sDAI Gnosis → Morpho → Aave v3 → Aave Umbrella → Pendle PT. After that, separate commits for the sDAI APY fix and the dead-code deletion (`aave-api-v2` route + lib, `useMorphoBalances`, `useSDaiBalances`, `useDsrData`).

### sDAI APY fix

The sDAI-on-Gnosis APY is the **raw SSR APY**. `ratio × SSR APY` multiplied the yield by the share price (~1.27×) and was a bug. It affected Aave's sDAI reserve row, which adds the sDAI native APY. Fixed in its own commit.

## Consequences

- Adapters can run in Node, which steps 2–5 need: detection, reproducing a break, evals.
- An agent adding a protocol writes one adapter file, registers it, and runs one command. It never touches React or the risk config.
- UI unchanged for working adapters. Deliberate behaviour changes:
  - A failing adapter no longer blocks the page.
  - One dead Aave chain no longer hides all Aave chains.
  - The sDAI APY is fixed.
  - Morpho 18-decimal balances are corrected once Morpho is back.
- Contract reads moved from wagmi `useReadContracts` to viem `multicall` on wagmi's own client (`getPublicClient` from `wagmi/actions`). Same RPC, no new runtime dependency. Aave keeps its ethers-based `UiPoolDataProvider`.
- Pendle adds a batched `decimals()` read per chain (one multicall each) to fill `poolTokenDecimals`.
- Cost: one dev dependency (Vitest), with the matching `package-lock.json` update `npm ci` needs. `yarn.lock` isn't touched. Live tests use public APIs and the RPC quota.

## Known broken

The live status per adapter is whatever `npm run test:adapters` reports. Status at the end of step 1 (2026-12-14):

| Adapter | Category | Evidence |
|---|---|---|
| beefy | pass | 27 opportunities (warning: `sky-usds-spk` at 9 USDS/share, real on-chain value) |
| sky-ssr | pass | 2 (unlisted: sUSDS mainnet + base) |
| sdai-gnosis | pass | 1 |
| **morpho** | **schema_changed** | `Cannot query field "id" on type "Vault"` (HTTP 400). First repair case for step 3. |
| aave-v3 | pass | 44 |
| aave-umbrella | pass | 3 |
| pendle-pt | pass | 18. At audit time, only **expired** markets matched the name filter (APY 0): data is valid, coverage is poor (future work). |

Issues found and fixed while migrating (each in its own commit):
- Beefy fetch errors left Explore loading forever.
- One failing Aave chain hid every Aave chain.
- viem has no multicall3 for Plasma, so reads there use individual calls (as wagmi did).
- Morpho's 18-decimal-asset balances were off by 1e12.
- The sDAI APY multiplication.

## Known security issue (not fixed here)

- `src/pages/api/exchanges/kraken/[...endpoint].ts` sets `rejectUnauthorized: false`, so TLS verification is off on a request that carries the user's Kraken API key and signature. To fix in a separate PR.

## Future work

- Recorded fixtures (HTTP + RPC replay) for offline, deterministic tests. Dropped from step 1: tests are live only.
- An exchange adapter interface (Binance, Coinbase, Kraken, Bitstamp).
- Unifying positions on `poolTokenDecimals + rateToPrincipal`.
- Beefy `avax` chain mapping, Pendle market name filter.
- Lockfile cleanup (npm vs yarn).
