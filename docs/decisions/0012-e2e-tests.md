# ADR 0012: E2E tests, smoke on recorded data and nightly on live data

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-25
- Scope: `e2e/`, `ci.yml`, `e2e-nightly.yml`. How to use them: `docs/agent/e2e.md`.

## Context

Nothing checked what the user sees. Adapter tests cover the sources and unit tests the server, but a wrong total or a page
that never loads only showed up by hand. Neozaru asked for a smoke test of 2-3 minutes at most on PRs, and a longer
nightly run that opens issues with screenshots. It must run locally too, and cost nothing beyond the Claude subscription.

## Decision

1. **Playwright**, `@playwright/test`, a dev dependency. It brings the runner, screenshots, phone emulation and the
   browser tools of the exploration. Rejected: Cypress (heavier, no built-in browser tools for an agent); vitest browser
   mode (made for components, not a built app).
2. **PRs use recorded data**, served in place of `/api/*` and outside hosts. Rejected: live data (PRs would go red when a
   protocol is down, and need the RPC key); made-up data (hides real shapes: 18 decimals, long names, empty pools).
3. **Nightly uses live data and compares with a direct chain read**, not with stored numbers, which would go stale.
4. **Unrelated public wallets**, contracts with a published address, linked in `e2e/wallets.json`. A protocol held only by
   personal accounts has no wallet; the gap is listed in `docs/agent/e2e.md`. Rejected: Neozaru's own (public repo and issues); random
   whales (may be a person, may leave any day).
5. **No Claude in the scripted tests.** Exploration is started by hand, with a small model, few turns and the subscription
   token only. Rejected: every night (eats the quota that fixes need); an API key (billed per use).
6. **A script confirms what Claude finds.** No issue without two replays. Rejected: trusting its report.
7. **At most 3 issues a night, opened by the mallow-agent App** after Claude has finished, so Claude never has the write token
   (ADR 0008).
8. **Screenshots on a branch**, `e2e-screenshots`, linked by commit. GitHub has no API to attach an image to an issue.
   Rejected: run artifacts only (expire, can't be shown in the issue); an outside image host.

## Consequences

- PRs get one more job, which builds the app a second time. The tests themselves take under 30 s.
- A change of an adapter's fields can need `yarn e2e:record`.
- The nightly job holds `contents: write` for the screenshots, in its last steps only.
- `data-testid` attributes were added to the total, the APY, the loading spinner and the table rows.
