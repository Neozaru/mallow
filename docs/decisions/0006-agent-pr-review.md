# ADR 0006: automatic read-only PR review by a stronger model

- Status: **Proposed** (for review by Neozaru)
- Updated by: ADR 0008 (2026-12-24) for the model ids and limits below
- Date: 2026-12-15
- Scope: step 3 (repair) of the autonomy roadmap. Extends ADR 0002 and 0004. How-to: `docs/agent/workflow.md`.

## Context

agent-fix and agent-review (Sonnet) write PRs; Neozaru is the only reviewer. A second opinion from a stronger
model, with fresh context, should catch mistakes before he reads the PR, without adding a second approver.

## Decision

1. **`agent-pr-review.yml` on `pull_request`** (opened, synchronize, ready_for_review), only when the PR
   author is `mallow-agent[bot]` or the repo owner, the head repo is this repo (no forks), the PR is not a
   draft, and `AGENT_FIX_DISABLED` is not `true`. Concurrency per PR, a new push cancels the running review.
   15 min, 30 turns.
2. **Models pinned with `--model`.** Reviewer: `claude-opus-5-5`. Authors (agent-fix, agent-review):
   `claude-sonnet-5-5`. No reliance on the action's default.
3. **Read-only Claude, no command execution.** Tools: Read, Glob, Grep only (`--permission-mode dontAsk`
   denies the rest: no Bash, no Edit/Write, no web). The reviewer doesn't run lint/tsc/tests: it reads the
   diff and the PR's CI results (CI already runs them). So no Node install, no PR code executed in the job,
   and no token in Claude's env besides the action's read-only `GITHUB_TOKEN`. What it would have fetched with
   commands is written to `.agent-context/` beforehand: full diff, base-branch ADRs.
4. **Output through `--json-schema`, posted by the workflow.** Claude returns `{verdict, blocking, nits,
   ci}` (`scripts/agent/pr-review-schema.json`). A later step creates the App token (only
   `pull-requests: write`), renders it (`pr-review-comment.sh`) and creates or updates **one** comment found by
   the marker `<!-- mallow-agent:pr-review -->`. So Claude can't approve, request changes, push or comment, and
   a failed run replaces a stale verdict with a failure note. `@` in the review is defused (no pings, never
   `@mallow-agent`).
5. **Context as untrusted data** (ADR 0004): `pr-context.sh --no-trigger` (PR, CI, comments, linked issue,
   diff inside nonce markers). Earlier automatic reviews are left out only when authored by mallow-agent and
   starting with the marker. ADRs: the base versions in `.agent-context/decisions/`.
   On mallow-agent PRs the scripts come from the base branch; on the owner's PRs from the PR itself.
6. **Rules from base on mallow-agent PRs.** Before the Claude step, every `CLAUDE.md` and `.claude/` at any
   depth (Claude Code loads nested ones too, e.g. `src/adapters/CLAUDE.md`) is deleted from the checkout, then
   the ones on `origin/<base>` are restored: one the PR added is gone, one it changed is back to the base
   version. So an agent PR can't rewrite the rules it is reviewed against. On the owner's PRs the PR's copy is used.
7. **Action settings.** `allowed_bots: mallow-agent`: its pushes start the run, and the action refuses bot
   actors otherwise. Safe only because of the author and same-repo guards in the job `if`.
   `restrict_untrusted_prs` stays at its default: Claude runs no command anyway.

## Consequences

- One Opus run per push on agent and owner PRs (cost: Console spend limit; kill switch shared with agent-fix).
- The review is advice: it never blocks the merge. Neozaru can answer `@mallow-agent ...` on agent PRs to
  start the agent-review loop.
- Eval data: verdicts vs Neozaru's merge/close decisions.
