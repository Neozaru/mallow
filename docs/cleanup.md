# Temporary things, to remove

One line per feature flag or piece of old code kept for a while: what it is, where it is, when it can go. A PR that adds
one adds its line here (`CLAUDE.md`). Removing is a change of its own.

| What | Where | Can be removed |
|---|---|---|
| `FEATURE_REMOTE_SETTINGS`, and the local-only mode it keeps alive (no sync, "Saved only in this browser") | `src/lib/server/features.ts`, `src/pages/api/portfolio.ts`, `ProvidersBundleWrapper.tsx`, `SourcesDialog.tsx`, `.env.example`, `deploy/README.md`, `e2e/` | When saving on the server has run in prod without trouble and the owner no longer wants the switch. The local copy stays, and so does local-only for a site without a database |
| A manual position counted as EUR when its name has EUR (and no USD) | `getPositionCurrency` in `src/lib/positionCurrency.ts`, `e2e/smoke.spec.ts` | When a manual position has an optional currency |
| `FEATURE_STOCKS` | `src/lib/server/features.ts`, the routes under `src/pages/api/stocks*`, `DashboardTabs.tsx`, `ExploreComponent.tsx`, `.env.example`, `deploy/README.md`, `e2e/` | When the owner no longer wants to be able to switch the stocks off |
| The former name "Sources" of the Watchlist button, also matched for the base build of the screenshots | `openWatchlist` in `e2e/shots.spec.ts` | Once the rename is on `main` |
