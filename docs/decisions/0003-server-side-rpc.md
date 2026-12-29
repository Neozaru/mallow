# ADR 0003: adapters and chain reads run on the Next.js server

Status: accepted (owner decision on issue #8). Amends the "everything runs in the browser" part of ADR 0001.
Amended by ADR 0022: with a database, adapter results are kept in it and refreshed in the background (no longer "no
database, no job").

## Problem

RPC URLs were `NEXT_PUBLIC_<CHAIN>_URL`, injected in every page by `next-runtime-env`'s `PublicEnvScript`.
They hold an Alchemy key, so every visitor received it.

## Decision

- **Adapters run on the server**: `GET /api/adapters/<id>` runs `runAdapter` with `src/adapters/context/server.ts`
  (the same context as the contract tests) and returns the `AdapterResult`. One endpoint per adapter, so one
  failing adapter never blocks the page. Dependencies are resolved on the server. Results are cached (see
  Consequences); responses carry `fetchedAt`.
- **Wire format** (`src/adapters/serialize.ts`): `bigint` and `Date` are tagged, errors keep their `kind`, and
  RPC URLs / the key are redacted from messages. `convertPrincipalToLP` is a function, so adapters send
  `lpSharePrice` and the hook rebuilds the function.
- **No RPC from the browser.** Balances, sDAI conversion, allowance, swap quote and tx receipt are read by
  `/api/balances`, `/api/sexydai-assets`, `/api/allowance`, `/api/swap-quote`, `/api/tx-receipt/[chainId]/[hash]`.
  Each runs one fixed call shape on an enabled chain with validated inputs (`src/lib/server/validate.ts`). No
  generic RPC proxy. Transactions are still built, signed and sent by the user's wallet (wagmi connector).
  ESLint `no-restricted-imports` keeps reads out of the browser. The wagmi config keeps `http()` transports
  (public RPCs) only because wagmi requires one.
- **One RPC env var**: `ALCHEMY_API_KEY`, read with `process.env` in `src/lib/server/rpc.ts`. Chains declare a
  non-secret `alchemySubdomain` in `mallow.config.ts` (optional `rpcUrl` override). Key unset: public RPCs, tried in turn (viem's
  default, then `src/lib/server/publicRpcs.ts`; 2026-12-25), with a short timeout.
  `npm run check:rpc` verifies `eth_chainId` on every chain.

## Consequences

- Two small dependencies, both without dependencies of their own: `lru-cache` and `rate-limiter-flexible`
  (owner decision on issue #15: well-known libraries, no hand-rolled Maps/counters). No database, external
  cache, job, or separate service. Next's built-in data cache doesn't fit `pages/api` routes.
- The server does the RPC load that each browser did. To bound it, there are in-memory (per Next process)
  caches, tuned in `src/lib/server/limits.ts` (0 disables):
  - Adapter results (`src/adapters/serverRun.ts`, `lru-cache` `fetch()`: concurrent runs share one promise):
    10 min, or the adapter's `staleTimeMs` if shorter. A result with `partialFailures`, or computed while a
    dependency failed (fallback used), gets 10 s. Failures are never cached.
  - Balances (`src/lib/server/balancesCache.ts`): 60 s, per (chainId, sorted accounts, sorted tokens); 10 s
    when some call failed. Allowances, swap quotes and receipts are never cached.
  - `force=1` on `/api/adapters/<id>` and `/api/balances` refetches and stores the fresh result. The browser
    keeps a short react-query `staleTime` (30 s) so it doesn't stack on the server TTL; the Pro page Refresh
    button forces every adapter and balances query.
- Rate limit (`rate-limiter-flexible` `RateLimiterMemory`, `rateLimited()` in `src/lib/server/rateLimit.ts`,
  called by every read route): per client IP per route, 429 + `Retry-After`; `/api/balances` is weighted by its
  number of calls. `force=1` also consumes a stricter per-route budget (`FORCE_RATE_LIMITS`). Client IP = socket
  address; `x-forwarded-for` is read only when env `TRUST_PROXY` is set, and then its LAST entry (earlier ones
  are client-controlled). IPv6 addresses are grouped by /64. State is lost on restart and not shared between
  processes: acceptable for a single instance.
- Balance routes accept any well-formed token address on an enabled chain (pool tokens are dynamic, coming from
  adapters, so a static allowlist isn't possible). They are limited to `balanceOf`, with size caps.
