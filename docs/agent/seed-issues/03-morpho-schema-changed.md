---
title: "[protocol broken] Morpho adapter: GraphQL field `id` removed from `Vault` (schema_changed)"
---
### Category

protocol broken

### Severity

medium

### Evidence

```text
npm run test:adapters (2026-12-14):
morpho  schema_changed  0 opportunities
schema_changed: POST https://blue-api.morpho.org/graphql: HTTP 400
{"errors":[{"message":"Cannot query field \"id\" on type \"Vault\".","status":"GRAPHQL_VALIDATION_FAILED"}]}
```

Query: `src/lib/graphqlMorpho/GET_VAULTS` (imported at `src/adapters/morpho/index.ts:5`).
The field is used as the opportunity id at `src/adapters/morpho/index.ts:56` (`id: vault.id`).
No Morpho vault is listed in Explore while this fails.

### Affected files / adapters

adapter: morpho
src/lib/graphqlMorpho/GET_VAULTS
src/adapters/morpho/index.ts

### Suggested fix

Remove `id` from the query and build the opportunity id from fields that still exist. Ids must stay
**stable** (they appear in swap URLs, see CLAUDE.md): find what `Vault.id` used to contain (git history,
Morpho API changelog, or a value you can reproduce from `address` + `chain.id`) and rebuild exactly the same
string. If the old format can't be reproduced with certainty, stop and ask Neozaru on the issue instead
of picking a new format.

### How to verify

- `npm run test:adapters` shows `morpho  pass` with a non-zero count.
- The PR states the id format before and after, with one example id, and why it is identical.

### Source

agent session

### Fingerprint

agent-session:protocol-broken:morpho:schema_changed
