# ADR 0004: mallow-agent iterates on its own PRs from `@mallow-agent` comments

- Status: **Proposed** (for review by Neozaru)
- Updated by: ADR 0008 (2026-12-24) for points 2 (push command), 4 and 6 and the limits below
- Date: 2026-12-15
- Scope: step 3 (repair) of the autonomy roadmap. Extends ADR 0002. How-to: `docs/agent/workflow.md`.

## Context

`agent-fix.yml` opens a PR, but review feedback on that PR triggers nothing: Neozaru has to fix things by hand
or re-run the whole fix. We want "comment → new commits on the same PR", with the same safety as agent-fix.

## Decision

1. **A comment command, scoped tightly.** `@mallow-agent <instructions>` on a PR comment, inline review comment
   or review body. ADR 0002 rejected `/fix` for *approving* issues (spoofable, triggered by quotes); here the
   approval already happened (the PR exists) and the risk is bounded: the job only runs when the author is the
   repo owner, only on open, in-repo PRs whose branch starts with `agent/`, and pushes only to that branch.
2. **Agent mode with our own prompt, not the action's tag mode** (`trigger_phrase: "@mallow-agent"`).
   Tag mode (claude-code-action v1.0.298) would give trigger detection, a progress comment, PR-head checkout
   and a push wrapper pinned to the branch. But it isn't simpler once our rules are kept: setting `prompt`
   switches comment events to agent mode, so our rules could only go through `--append-system-prompt`; its
   prompt feeds the whole PR conversation as context instead of isolating the trigger comment; it doesn't
   restrict to `agent/*` branches; and its tracking comment duplicates our 👀 + one-reply design. We keep the
   job `if`, the PR check, and the tool allowlist either way, so tag mode would only replace the prompt.
   We took its best idea instead: the push is **one exact allowed command**,
   `git push origin HEAD:refs/heads/<branch>` (no flags, no other ref), rather than `git push:*` + deny rules.
3. **The trigger comment is the only instruction.** `.agent-context/pr.md` puts it between markers carrying a
   per-run random nonce; PR body, issue, earlier comments, CI status and diff come after, inside "untrusted"
   markers with the same nonce. Untrusted text can't forge a marker it can't guess.
4. **Trusted scripts.** `pr-context.sh`, `review-prompt.sh/.md` and `issue-context.sh` are read from the default
   branch (`git show origin/main:...`), not from the checked-out PR branch, which earlier agent commits may
   have changed.
5. **Locking.** The review job's concurrency group is computed by a cheap `guard` job: `agent-fix-issue-<n>`
   for `agent/issue-<n>-*` branches (the same group as agent-fix, so they never push to one branch at once,
   without changing `agent-fix.yml`), else `agent-review-pr-<pr>`. `cancel-in-progress: false` and
   `queue: max` (GitHub's default keeps only one pending run and cancels older ones). Job-level, so skipped
   runs (other people's comments, bot replies) never take a slot.
6. **`restrict_untrusted_prs: false`.** The action never trusts a PR authored by a bot and would deny
   npm/npx, so the agent couldn't run lint/tsc/build. The code is mallow-agent's own on an in-repo branch,
   the same exposure as agent-fix. The action still restores `.claude/` from the base branch.
7. **Every comment gets an answer.** 👀 when the guard passes; one PR reply by Claude; if Claude fails or
   leaves no reply, the workflow posts one with the run link.

## Consequences

- Neozaru reviews in GitHub as usual; corrections become agent commits on the same PR, recorded as eval data
  ("fix accepted after review commits").
- One Claude run per `@mallow-agent` comment (45 min, 80 turns max). Same kill switch as agent-fix.
- `npm run` executes code the agent wrote: the allowlist limits mistakes, not a determined attacker (as in
  ADR 0002). No `ALCHEMY_API_KEY` in the job.
- actionlint (≤ 1.7.12) doesn't know `concurrency.queue` yet and flags it; GitHub accepts it.
