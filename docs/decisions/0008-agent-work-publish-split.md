# ADR 0008: Claude's job can't write to GitHub; agent behaviour leaves `.github/`

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-24
- Scope: all agent workflows. Updates ADR 0002, 0004, 0006 and 0007.
- Updated by: ADR 0014 (2026-12-28): the agent can now change workflows in its PRs.

## Context

Two problems, found by reviewing the whole setup before giving agent-fix web access:

1. **The App token sat next to untrusted input.** In agent-fix and agent-review, Claude's job held a token that
   can push and comment, plus `id-token: write`. Claude reads public issues (and now web pages) there and runs
   code it wrote (`yarn test:adapters`), so tool deny rules could not protect the token.
2. **Too much needed Neozaru's own push.** Models, turns, time limits, tool lists, issue texts and dedupe logic
   were written in `.github/workflows/`, which mallow-agent can't push. Issue #49 (allow web tools) stopped on
   that, and PR #48 had to leave outdated ADR instructions in `protocol-discovery.yml`.

## Options

1. **Give the App the Workflows permission.** Rejected: the agent could then change its own triggers, guards and
   secrets in the PR branch, where they can run before any review.
2. **Keep one job, add more deny rules.** Rejected: they don't bind code run by the tests.
3. **Two jobs, and thin workflows** (chosen).

## Decision

1. **`agent-run.yml`, shared by agent-fix and agent-review.** `work`: Claude, read-only `GITHUB_TOKEN`, no App
   key, no OIDC. It leaves commits (a git bundle) and texts in an artifact. `publish`: fresh runner, App token,
   runs no agent code, checks the artifact, then pushes, opens the PR or comments.
2. **Tool lists are for guidance, not security.** With no write token to protect, Claude gets `yarn` and `git`
   in general (it can add a dependency an ADR asked for, run one test, merge `main`), and the web.
3. **Workflows keep only what must be there:** triggers, guards, permissions, secrets, action pins. The rest is
   in `scripts/agent/`, read from the default branch, so mallow-agent can change it by PR.
4. **Changes to the agent's own rules are flagged by a script**, not by the reviewer model, in the automatic
   review comment.
5. **Branches never collide.** A leftover branch from a closed attempt is kept; the next one gets `-2`.
6. **CI runs `yarn check:all`**, which now includes the unit tests. They were not in CI, and one had been failing.
7. **Dependabot** updates the action pins monthly. **Schedules use `timezone: Europe/Paris`**: no more edits
   when the clocks change.

## Consequences

- Still possible: leaking the Claude key from the `work` job. A spend limit is the control.
- An agent PR can now propose looser rules. It takes effect only once Neozaru merges it.
- Neozaru still pushes changes to triggers, guards, permissions and secrets.
- A result refused by `publish` isn't lost: the commits are in the run's artifact.
