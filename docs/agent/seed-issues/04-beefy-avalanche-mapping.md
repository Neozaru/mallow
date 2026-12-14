---
title: "[bug] Beefy adapter drops Avalanche vaults (Beefy chain name `avax`, mapped as `avalanche`)"
---
### Category

bug

### Severity

medium

### Evidence

```text
src/adapters/beefy/index.ts:11-12  comment: "Beefy calls Avalanche "avax", so Avalanche vaults are currently not matched"
src/adapters/beefy/index.ts:23     avalanche: avalanche.id,

GET https://api.beefy.finance/vaults (2026-12-14), distinct `chain` values include: avax (no "avalanche").
Active single-asset vaults on avax: USDC x1, USDT x1. Both are dropped by chainIdOf() today.
```

Avalanche is enabled in `src/mallow.config.ts` (`enabledChains`). Also listed in ADR 0001 "Future work".

### Affected files / adapters

adapter: beefy
src/adapters/beefy/index.ts

### Suggested fix

Map Beefy's `avax` to `avalanche.id` in `beefyNameToChainId` (keeping the `avalanche` key is harmless),
and remove the "known issue" comment. Ids of existing vaults don't change.
Out of scope: Beefy also lists `gnosis`, `mantle` and `plasma` (enabled in mallow), but they have no active
single-asset vaults today, so mapping them changes nothing yet.

### How to verify

- `npm run test:adapters` shows `beefy  pass`, and the opportunity count goes up by the Avalanche
  stablecoin vaults (and their boosts), with `chainId` 43114.
- Before/after report lines in the PR.

### Source

agent session

### Fingerprint

agent-session:bug:beefy:avax-chain-mapping
