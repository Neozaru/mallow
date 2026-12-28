# ADR 0002: Human-in-the-loop agent workflow (issue → approval → PR)

- Status: **Proposed** (for review by Neozaru)
- Updated by: ADR 0008 (2026-12-24) for the job layout, limits and tool list below; ADR 0014 (2026-12-28) for
  the App's Workflows permission
- Date: 2026-12-14
- Scope: step 2 of the autonomy roadmap. How-to: `docs/agent/workflow.md`.

## Context

Step 1 gave mallow contract tests and a list of real defects. The next steps (nightly bug hunting, protocol
watch, evals) need one safe path from "something is wrong" to "a reviewed fix is merged", with Neozaru
approving every step that changes code.

## Decision

1. **Labels are the approval signal.** `agent:triage` = reported; `agent:fix` = approved. The fix workflow
   only runs when the label is added by the repo owner (`sender.login == repository_owner`). Labels are
   native to GitHub, need no new service, are visible on the issue timeline with who and when, and work
   from the phone. A comment command (`/fix`) was rejected: easier to spoof and to trigger by accident in
   quoted text.
2. **A dedicated GitHub App identity (`mallow-agent`).** Every write (branch, commit, PR, comment) uses an
   App installation token, not `GITHUB_TOKEN` and not Neozaru's account. So: agent work is clearly
   attributed (`mallow-agent[bot]`), PRs trigger CI (events created with `GITHUB_TOKEN` don't), permissions
   are scoped (Contents, Pull requests, Issues; **no Workflows**, so the agent can't change its own
   workflows), and the installation can be suspended in one click.
3. **Never auto-merge.** The agent opens PRs only. `protect-main` requires a PR and 1 approval, and the
   agent's tool allowlist excludes `gh pr merge` and `gh api`. Merge stays Neozaru's decision: it is
   the final approval signal, and the one we want to measure.
4. **Claude Code via `anthropics/claude-code-action`, pinned by SHA**, in automation mode (prompt given).
   Limits: 45 min job timeout, `--max-turns 80`, a tool allowlist (`--permission-mode acceptEdits`
   + `--allowedTools`), no web tools, `concurrency` per issue. The prompt lives in
   `scripts/agent/fix-prompt.md` and can be rendered locally. The issue text goes in a file and is
   treated as data; only Neozaru's comments count as guidance.
5. **A safety net after the agent.** The workflow checks the result: either an open PR on the issue's
   branch, or `agent:fix` removed with an explanation. Otherwise it comments and removes the label itself,
   so an issue never stays silently "approved but nothing happened".

## Rejections and outcomes become eval data

Every decision is a GitHub event, with no separate database:

| Signal | Meaning for evals |
|---|---|
| Closed as *not planned* + reason | False positive from the reporter (job or human), with a reason |
| `agent:fix` added | True positive, worth fixing |
| Agent removed `agent:fix` with a comment | Agent declined (good or bad call, to grade) |
| PR merged without changes | Fix accepted as is |
| PR merged after review commits/comments | Fix accepted with corrections |
| PR closed unmerged | Fix rejected |

Step 5 exports these by label, state, `state_reason`, and the `Source` and `Fingerprint` fields of the
issue form, then scores each reporter (job) and the fixer separately.

## Design hooks for the two nightly jobs

- **protocol-watch: implemented** (broken adapters only, with the two-night rule) in
  [`.github/workflows/protocol-watch.yml`](../../.github/workflows/protocol-watch.yml); how it runs:
  [`docs/agent/workflow.md`](../agent/workflow.md#nightly-protocol-watch).
- **protocol discovery: implemented** (weekly). A script shortlists DefiLlama stablecoin protocols no
  adapter covers and nobody proposed yet; a read-only Claude run picks 0–3 low-risk ones (`protocol new`
  issues, or one proposal with the next best) and covered protocols gone from DefiLlama get a
  `protocol removed` issue. Unlike protocol-watch it makes one Claude call a week, with no write token. In
  [`.github/workflows/protocol-discovery.yml`](../../.github/workflows/protocol-discovery.yml); how it runs:
  [`docs/agent/workflow.md`](../agent/workflow.md#weekly-protocol-discovery). Approving a candidate
  (`agent:fix`) ships the adapter and a mini record `docs/protocols/<id>.md` in one PR (no ADR per protocol).
- **bug-hunt:** built as the weekly `code-audit`, which must prove each bug with a test: ADR 0013.

Both only **open issues** with `scripts/agent/open-issue.sh` (or the same API call) and the
`agent:triage` label. They never push or open PRs.

| Job | Runs | Opens |
|---|---|---|
| code-audit (weekly, ADR 0013) | Claude Code reads the changed app code and proves each bug with a failing test | `bug` issues with the test; `security` issues without details |
| protocol-watch | `npm run test:adapters` live | `protocol broken` (from report categories) |
| protocol-discovery (weekly) | DefiLlama yields shortlist, then a read-only Claude pick (risk first) | `protocol new` (0–3, or one proposal), `protocol removed` (gone from DefiLlama) |

**Dedupe with a stable fingerprint.** Each issue body has a `Fingerprint` field:
`<job>:<category>:<subject>:<detail>`, e.g. `protocol-watch:protocol-broken:morpho:schema_changed` or
`bug-hunt:security:src/pages/api/exchanges/kraken:tls-verification-disabled`. It is built only from stable
parts (no line numbers, timestamps or counts). Before creating, the job searches **open and closed** issues
for the fingerprint:
- open → skip (optionally add a "still seen on <date>" comment, at most weekly);
- closed as *not planned* → skip: the rejection stands until Neozaru reopens it;
- closed as *completed* → a regression: open a new issue that links the old one.

`inconclusive` adapter results never open issues; a `protocol broken` issue needs the same failure on two
consecutive nights.

## Consequences

- Neozaru's work per issue is: read it, add a label or close it, review a PR.
- First push of the workflow files needs the App's Workflows permission. Grant it for that push only, then
  remove it, so the agent can't edit workflows afterwards.
- The agent job gets no RPC key (it uses public RPCs; `ALCHEMY_API_KEY` stays out of its env, see
  `docs/agent/workflow.md`) and a 1-hour App token. `npm run` scripts can execute code the agent wrote, so the allowlist limits mistakes, not a
  determined attacker. That's why triage (Neozaru) is the gate, and why issue text is data.
- Cost: one Claude run per approved issue, capped by turns and timeout. Use a dedicated API workspace with
  a spend limit.
