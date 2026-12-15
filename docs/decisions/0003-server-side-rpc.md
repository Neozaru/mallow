# ADR 0003: adapters and chain reads run on the Next.js server

Status: accepted (owner decision on issue #8). Amends the "everything runs in the browser" part of ADR 0001.

## Problem

RPC URLs were `NEXT_PUBLIC_<CHAIN>_URL`, injected in every page by `next-runtime-env`'s `PublicEnvScript`.
They hold an Alchemy key, so every visitor received it.

## Decision

- **Adapters run on the server**: `GET /api/adapters/<id>` runs `runAdapter` with `src/adapters/context/server.ts`
  (the same context as the contract tests) and returns the `AdapterResult`. One endpoint per adapter, so one
  failing adapter never blocks the page. Dependencies are resolved on the server. Identical concurrent runs
  share one promise; nothing is cached (the browser keeps TanStack's `staleTime`).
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
  non-secret `alchemySubdomain` in `mallow.config.ts` (optional `rpcUrl` override). Key unset: viem's public RPC.
  `npm run check:rpc` verifies `eth_chainId` on every chain.

## Consequences

- No new dependency. No database, external cache, job, or separate service.
- The server does the RPC load that each browser did. To bound it, there is an in-memory (per Next process)
  cache of successful adapter results (default 60 s, or the adapter's `staleTimeMs`; failures are never cached;
  balances, allowances and swap quotes are never cached) and a fixed-window rate limit per client IP per route
  (429 + `Retry-After`; `/api/balances` is weighted by its number of calls). Both are tuned in
  `src/lib/server/limits.ts` (0 disables). Client IP = first `x-forwarded-for` entry, else the socket address:
  the production reverse proxy must set that header, or clients can spoof it. State is lost on restart and not
  shared between processes: acceptable for a single instance.
- Balance routes accept any well-formed token address on an enabled chain (pool tokens are dynamic, coming from
  adapters, so a static allowlist isn't possible). They are limited to `balanceOf`, with size caps.
