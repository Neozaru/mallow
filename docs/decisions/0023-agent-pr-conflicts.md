# ADR 0023: mallow-agent resolves conflicts with `main` on its open PRs by itself

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-30
- Scope: a new workflow, agent-conflicts; agent-run gets the role `conflicts`. Extends ADR 0004 and 0008. Issue #131.

## Context

With several mallow-agent PRs open, merging one often puts another in conflict with `main`. Neozaru had to notice it
and ask with `@mallow-agent merge main and fix the conflicts` each time. Neozaru still does every merge into `main`.

## Options

- **Trigger:** `push` to `main` (claude-code-action v1.0.298 refuses that event:
  [`context.ts`](https://github.com/anthropics/claude-code-action/blob/bbf0250c9672175517039bce8e01e0ec1dfc7b23/src/github/context.ts));
  a schedule (hours late); **a PR merged into `main`, plus a manual run** (chosen).
- **Finding conflicts:** GitHub's `mergeable` field (computed late, often unknown right after a merge); Claude (costs
  quota even with no conflict); **`git merge-tree` in a script** (chosen).
- **Remembering what was tried:** a label (doesn't say for which commits); a database or cache (something more to
  run); **a marker line in the comment on the PR** (chosen).
- **A plan-only PR first:** not done, as in ADR 0014 (one approval for a workflow change).

## Decision

1. `agent-conflicts.yml` runs when a PR is merged into `main`. `conflicts-find.sh` (no Claude) keeps the open PRs
   that mallow-agent authored, on an `agent/*` branch of this repo, without the label `on-hold`, that no longer merge
   with `main` and weren't tried at these two commits. None: nothing happens.
2. One `agent-run` per PR, one at a time, holding the lock agent-fix and agent-review use for that branch. With the
   lock, the same script checks the PR again; nothing left to do: no Claude, no comment.
3. Claude merges `main` into the branch (`conflicts-prompt.md`, no web access). PR text, comments and file contents
   are untrusted data.
4. `publish` pushes to that branch only (no force push) when the result contains the merge and no conflict marker, and
   comments which files were in conflict, how each was resolved, and any other file the run changed. Not safe to
   resolve (`stop.md`): nothing is pushed, and the comment says what Neozaru has to decide. The other checks of ADR
   0008 and 0014 apply unchanged, the secret scan included.
5. Every comment of such a run starts with the two commits. That pair isn't tried again.
6. Subscription token only (`CLAUDE_CODE_OAUTH_TOKEN`), never the API key. Kill switch: `AGENT_FIX_DISABLED`.

## Consequences

- Claude now starts and pushes without a comment from Neozaru, on PRs not yet reviewed or already reviewed: read the
  merge commit before merging the PR.
- That the two sides are both kept, and that the checks ran, rests on Claude: a script can't tell. CI and the
  automatic review run again on the push (one more Opus review per resolved PR).
- A PR that stays unresolved is tried again after each later merge (a new pair), at most once each. `on-hold` stops
  it.
- A failed or cancelled run counts as tried. To retry the same pair: delete the comment and run the workflow by hand.
- A merged PR from a fork gets no secrets and starts nothing: run the workflow by hand.
