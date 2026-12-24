---
name: protocol-adapter
description: How to add a new protocol adapter to mallow or fix a broken one (e.g. after yarn test:adapters reports endpoint_gone, schema_changed or wrong_data). Use for any change under src/adapters/.
---

# Add or fix a protocol adapter

Read first: `CLAUDE.md` (rules + units table) and `src/adapters/types.ts`. Background: `docs/decisions/0001-adapter-interface.md`.

## Fix a broken adapter

1. `yarn test:adapters` and read the adapter's line (full details in `adapter-report.json`).
2. By category:
   - `schema_changed`: the API changed shape. Inspect the live response (WebFetch the URL in the error, or log it from
     a temporary test you delete afterwards; for GraphQL, query the schema). Update the query/fields and the parsing. Keep the output units identical.
   - `endpoint_gone`: the URL or contract moved or died. Find the protocol's current official
     API/contract (docs, GitHub, address book packages). If there's no replacement, stop and ask neozaru.
   - `wrong_data`: the fetch works but checks fail. Read each failure line: a value outside
     `[0, 1]` for APY usually means percent or APR; a `rateToPrincipal` around 1e6/1e12/1e18 is a
     scale/decimals bug; a decimals mismatch means `poolTokenDecimals` is wrong.
   - `inconclusive`: timeout or rate limit. Rerun later before changing code.
3. Keep ids stable, and keep the UI hook unchanged.
4. Rerun `yarn test:adapters` until the adapter passes, then `yarn tsc --noEmit -p .` and `yarn lint`.
5. One commit for the fix, then a PR (never merge). In the PR, say what changed upstream and paste the
   before/after report lines.

## Add a new adapter

1. Check it's in scope: read-only stablecoin yield, on a chain in `src/mallow.config.ts`.
2. Add the id to `AdapterId` in `src/adapters/types.ts`. If the protocol is new, add it to `Protocol` in
   `src/types/index.d.ts` and give it a risk level in `mallow.config.ts` `risks.protocols`. Flag the
   risk level in the PR for neozaru to decide; don't pick it silently.
3. Create `src/adapters/<id>/index.ts` exporting a `ProtocolAdapter`:
   - Use only `ctx.fetchJson` (REST; `fetchGraphql` for GraphQL), `ctx.getClient(chainId)` (viem
     reads; `multicallAllowFailure` / `readDecimals` from `../onchain`) and `ctx.deps`.
   - No React, wagmi hooks, `next`, `localStorage`, `@/wagmiconfig`.
   - Filter to `ctx.chainIds`. Wrap multi-chain fetches in `perChain` so one chain can't kill the rest.
   - `assertShape` every response field you rely on.
   - Respect the units table: APY fraction (convert APR), `rateToPrincipal` float, explicit `poolTokenDecimals`.
   - An upstream without CORS needs a proxy route in `src/pages/api/` **and** a Node mapping in
     `src/adapters/testing/nodeContext.ts`. Ask neozaru before adding a route.
4. Register it in `src/adapters/registry.ts`.
5. Expose it to the UI: a hook `src/hooks/use<Name>Opportunities.ts` calling `useAdapterOpportunities('<id>')`,
   added to `src/hooks/useOpportunities.ts` (Explore). Positions: if the pool token is a plain ERC-20
   held by the user, add a balance hook using `useBalancesFromOpportunities` and add it to `useOnChainBalances`.
6. `yarn test:adapters` must show `pass`. Then type check, lint, and check the UI with `yarn dev`
   (Explore lists the new rows, APY looks right).
7. PR with: what the protocol is, sources used, the report line, and a short risk note (protocol, chain,
   collateral, issuer). Never merge.
