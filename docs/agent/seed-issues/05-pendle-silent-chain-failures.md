---
title: "[bug] Pendle: per-chain fetch errors are swallowed and returned as an empty list"
---
### Category

bug

### Severity

low

### Evidence

```text
src/lib/getPendleAssets.ts:56-59
  } catch (e) {
    console.warn(`Error while fetching Pendle opportunities for chain ${chainId}`, e)
    return []
  }
```

`getPendleAssetsForChain` turns any failure (HTTP error, Pendle API change) into `[]`. The
`pendle-pt` adapter (`src/adapters/pendle-pt/index.ts`, via the route `src/pages/api/defi/pendle/assets.ts`)
can't tell "no markets" from "Pendle is down", so `npm run test:adapters` and `partialFailures` never see
it. That breaks the CLAUDE.md rule "never return a silent `[]`; per-chain failures go to `partialFailures`".

### Affected files / adapters

adapter: pendle-pt
src/lib/getPendleAssets.ts
src/pages/api/defi/pendle/assets.ts
src/adapters/pendle-pt/index.ts

### Suggested fix

Return per-chain failures from `getPendleAssets` instead of swallowing them (e.g. `{ assets, failures: [{ chainId, error }] }`),
have the route pass them through, and have the adapter report them in `partialFailures` (and throw an
`AdapterError` when every chain fails). Keep the opportunity ids and units unchanged.
The route response shape changes, so also update `src/adapters/testing/nodeContext.ts` (it calls
`getPendleAssets` directly). Ask Neozaru on the issue before changing the route if anything else uses it.

### How to verify

- `npm run test:adapters` still shows `pendle-pt  pass` with the same count.
- Temporarily pointing one chain at a bad URL (locally, not committed) shows it under `partialFailures`
  in `adapter-report.json` instead of disappearing.

### Source

agent session

### Fingerprint

agent-session:bug:pendle-pt:silent-chain-failures
