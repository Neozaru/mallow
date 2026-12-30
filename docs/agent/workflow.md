# Agent workflow: issue → approval → PR

How mallow-agent works on this repo, in plain words. Design and reasons: `docs/decisions/0002-agent-workflow.md`.

## The loop

1. **Report.** Someone opens an issue with the label `agent:triage`: a human, a local script
   (`scripts/agent/open-issue.sh`), and later the two nightly jobs. The issue follows the
   **Agent report** form (`.github/ISSUE_TEMPLATE/agent-report.yml`): category, severity, evidence,
   affected files, suggested fix, how to verify, source, fingerprint.
2. **Triage (Neozaru).**
   - **Approve:** add the label `agent:fix`. Optionally first add a comment saying how you want it fixed;
     the agent treats your comments as instructions and everyone else's text as data.
   - **Reject:** close the issue as **not planned**, with a one-line reason as the closing comment.
   - **Later / not sure:** leave it in `agent:triage`.
3. **Fix (agent).** Adding `agent:fix` starts `.github/workflows/agent-fix.yml`. It only runs when the label
   was added by the repo owner, on an open issue. Claude Code (headless) then:
   - reads the issue and its comments, `CLAUDE.md`, and the protocol-adapter skill when relevant;
   - makes a minimal fix and commits it locally as `mallow-agent[bot]`;
   - runs `yarn check:all` (lint, types, unit tests, agent script tests, build) and `yarn test:adapters`;
   - writes the PR title and body, or the reason why it can't fix it safely.

   Then a second job, `publish`, on a fresh machine, checks that result and pushes it to a new
   `agent/issue-<n>-<slug>` branch (`-2`, `-3`… when an earlier attempt left its branch), opens the PR with
   `Fixes #<n>` and comments the link on the issue. No fix, a refused result, a crash or a timeout: it comments
   why and removes `agent:fix` (back to triage). If a PR is already open for the issue, nothing runs: use
   `@mallow-agent` on that PR.
4. **CI.** The PR triggers `.github/workflows/ci.yml` (`yarn check:all`; live adapter tests as a
   non-blocking extra). Because the PR is pushed with the App token, CI runs on it.
5. **Review (Neozaru).** Review, request changes, or merge. The agent never merges and never pushes to `main`.
   Merging closes the issue through `Fixes #<n>`.

## Changelog and screenshots

Every mallow-agent PR has one line in `changelog/issue-<n>.md`, in plain words for someone who uses the app
(`changelog/README.md`); `yarn changelog` prints them all. The fix prompt asks for it, and `publish` adds one from the
PR title when it is missing. A PR that changes the screen also gets a before/after comment, made by a script, with no
Claude: see [`e2e.md`](e2e.md#beforeafter-screenshots-on-prs). Reasons: `docs/decisions/0015-pr-changelog-screenshots.md`.

## Asking for changes on an agent PR (`@mallow-agent`)

On an open mallow-agent PR (branch `agent/*`), write a comment that contains `@mallow-agent` and what you want:

```
@mallow-agent rename `fetchRates` to `fetchKrakenRates` and update the callers
```

It works in the PR conversation, as an inline review comment on a line (the agent gets the file, line and diff
hunk), or in a review body (Approve / Comment / Request changes). `.github/workflows/agent-review.yml` then:

- reacts 👀 on your comment (on the PR itself for a review body, which can't get reactions);
- checks out the PR branch, gives Claude Code your comment as **the only instruction** (PR body, issue,
  earlier comments and diff are passed as untrusted data, delimited by a random marker);
- Claude commits locally and runs `yarn check:all` (+ `test:adapters` if `src/adapters/` changed); it can also
  merge `main` into the branch if you ask it to fix conflicts;
- the `publish` job pushes to that branch only (fast-forward, no force push) and posts one reply: what changed (with the check results), the answer to a question, or why
  it did nothing / what it needs from you. If it crashes or leaves no reply, nothing is pushed and the comment
  has the run link.

Guards (all checked before anything runs; otherwise the run is skipped):

- the comment or review author is the repo owner (so bots, including mallow-agent's own replies, never
  trigger it);
- the text contains `@mallow-agent` (put it in one place only: a review body and its inline comments each
  start a run);
- `AGENT_FIX_DISABLED` is not `true` (same kill switch as agent-fix);
- the PR is open, its head branch starts with `agent/`, and it comes from this repo (no forks).

Notes:

- **One run at a time per branch.** Runs on the same PR wait in a queue (`queue: max`, nothing is dropped).
  For an `agent/issue-<n>-*` branch the lock is agent-fix's own group (`agent-fix-issue-<n>`), so a review
  can't push while agent-fix works on the same issue.
- The prompt and context scripts are taken from `main`, not from the PR branch.
- Editing a comment doesn't re-trigger: post a new one. Commenting on a non-agent PR does nothing.
- No `ALCHEMY_API_KEY` (same reason as agent-fix). Same limits and tools, web included.
- Stop a running review: cancel the run. Commits already pushed stay on the branch.
- The agent can change `.github/workflows/` when your comment needs it (see [Workflow changes](#workflow-changes)).

## Conflicts with `main` (`agent-conflicts`)

Merging a PR often puts another mallow-agent PR in conflict. That is now resolved by itself; you still do every merge
into `main`. `.github/workflows/agent-conflicts.yml` runs when a PR is merged into `main`:

1. **A script, no Claude** (`conflicts-find.sh`): for every open PR that mallow-agent authored on an `agent/*` branch
   of this repo, it tests the merge with `main` (`git merge-tree`). No conflict: nothing happens (no commit, no
   comment).
2. **One run per PR in conflict**, one at a time, with the same per-branch lock as agent-fix and agent-review. With
   the lock it checks again that the PR is open, not on hold and still in conflict, else it stops quietly. Claude then
   merges `main` into the branch, keeps the intent of both sides and runs `yarn check:all` (+ `test:adapters` if
   `src/adapters/` changed).
3. **`publish`** pushes to that branch only (no force push) and comments which files were in conflict, how each was
   resolved, and any other file it changed.
4. **Not safe** (the two sides contradict each other, or checks fail after the merge): nothing is pushed, and the
   comment says what you have to decide. Answer with `@mallow-agent <instructions>` as above.

- **`on-hold`:** add this label to a PR to have it left alone (create the label when you first need it).
- **Tried once:** the comment records the PR's commit and `main`'s. That pair is never tried again, also after a
  failed or cancelled run; a new commit on either side is a new pair. To retry the same one, delete the comment and run
  the workflow, or ask with `@mallow-agent merge main and fix the conflicts`.
- **Manual run:** Actions → agent-conflicts → Run workflow. Needed after merging a PR from a fork (it gets no
  secrets).
- **Kill switch:** `AGENT_FIX_DISABLED`, or disable the workflow. To stop a run, cancel it.
- **Cost:** subscription only (`CLAUDE_CODE_OAUTH_TOKEN`), nothing without a conflict. Limits: `conflicts` in
  `scripts/agent/config.json`. The push starts CI and the automatic review again.
- Design: `docs/decisions/0023-agent-pr-conflicts.md`.

## Automatic review (`agent-pr-review`)

When mallow-agent or Neozaru opens a PR, marks it ready for review, or pushes to it,
`.github/workflows/agent-pr-review.yml` runs a read-only review with a stronger model (Opus; the
authors use Sonnet; exact ids in `scripts/agent/config.json`), after waiting for CI to finish, and posts **one** comment as `mallow-agent[bot]`: verdict (looks good /
concerns), blocking issues with `file:line`, non-blocking nits, and the PR's CI results as it saw them.
It only reads (diff, files, CI status): it runs no command. When a mallow-agent PR changes the agent's own rules
or checks (`scripts/agent/`, `CLAUDE.md`, `.claude/`, `package.json`…), the comment lists those files, whatever the
model thinks of them: read them yourself.
Each new push updates the same comment. It never approves, requests changes, pushes or merges.

- Skipped for drafts, forks, other authors, and when `AGENT_FIX_DISABLED` is `true`.
- On mallow-agent PRs, every `CLAUDE.md` and `.claude/` (nested ones too) is taken from `main`, not from the PR.
- A new push cancels the running review.
- To act on it on an agent PR: reply `@mallow-agent <instructions>` (see above).
- Design: `docs/decisions/0006-agent-pr-review.md`.

## Labels

| Label | Meaning | Who sets it |
|---|---|---|
| `agent:triage` | New report, waiting for Neozaru | Reporter (form or script) |
| `agent:fix` | Approved: the agent should fix it | Neozaru only (others are ignored) |
| `on-hold` | On a mallow-agent PR: don't resolve its conflicts | Neozaru |

## Where decisions are recorded

Everything stays on GitHub, so it can be exported later as eval data (step 5):

| Decision | Record |
|---|---|
| Report accepted | `agent:fix` label event (+ optional guidance comment) |
| Report rejected | Issue closed as *not planned* + one-line reason |
| Agent gave up | Agent comment on the issue + `agent:fix` removed |
| Fix accepted | PR merged |
| Fix rejected | PR closed without merge (+ review comments) |
| Fix needed changes | Review comments, follow-up commits (`@mallow-agent` comments + agent commits) |

## Retry, stop, disable

- **Retry** a fix: remove `agent:fix`, add a comment with more guidance if useful, then add `agent:fix` again.
- **Stop a running fix:** cancel the run in the Actions tab. Anything already pushed stays on its
  `agent/issue-*` branch; delete the branch if you don't want it.
- **Disable the agent:** set the repo variable `AGENT_FIX_DISABLED` to `true`
  (Settings → Secrets and variables → Actions → Variables), or disable the `agent-fix` workflow.
  Unset the variable to enable it again.
- **Cut access entirely:** suspend the `mallow-agent` App installation (Settings → GitHub Apps).

## Nightly protocol watch

`.github/workflows/protocol-watch.yml` runs `yarn test:adapters` against the live sources every night
and opens one `agent:triage` issue per broken adapter (`endpoint_gone`, `schema_changed`, `wrong_data`),
as `mallow-agent[bot]`. It never fixes anything and makes no Claude call, so it costs no Claude quota.
The report also has one row per check of the tokenized stock sources (`stock-*`, ADR 0017), handled the same way.
`inconclusive` and `pass` only appear in the run summary.

- **Schedule:** 03:07 Paris time, all year.
- **Kill switch:** set the repo variable `AGENT_WATCH_DISABLED` to `true`, or disable the workflow.
- **Manual run:** Actions → protocol-watch → Run workflow.
- **Dedupe** by the key `protocol-broken:<adapter>:<category>` in issue bodies (the Fingerprint is
  `protocol-watch:<key>`):
  - an open issue has it → skip;
  - a closed *not planned* issue has it → skip (your rejection stands until you reopen it);
  - only closed *completed* issues have it → new issue (regression) that links the last one.
- **Two-night rule:** an issue is opened only if the previous run (nightly or manual) reported the same
  adapter in the same category. The job reads it from that run's `adapter-report` artifact. A first
  sighting only shows in the run summary. So a broken adapter gets its issue on the second night, and a
  manual test needs two runs in a row.
- **Redaction:** the repo is public and viem errors can contain the full RPC URL. Before anything uses
  `adapter-report.json`, the job replaces the Alchemy key (`g.alchemy.com/v2/<redacted>`) and other
  provider URLs (QuickNode, Infura, Ankr) in it, so neither the issues nor the uploaded artifact carry them.
- **Secrets:** `MALLOW_AGENT_APP_ID`, `MALLOW_AGENT_PRIVATE_KEY`, and `ALCHEMY_API_KEY` (without it the
  tests use public RPCs and report more `inconclusive`).
- **Where the Alchemy key goes:** protocol-watch and CI's live adapter job (`ci.yml`, which redacts its report
  the same way). CI doesn't pass it to mallow-agent's own `agent/*` PRs, and `agent-fix.yml` never gets it:
  that code and that Claude session work from public issue text, so a prompt injection could exfiltrate it.
  Those runs use public RPCs.
- Each run's summary has one row per adapter with what it did; the redacted report is a run artifact.

## Nightly E2E tests

`.github/workflows/e2e-nightly.yml` opens the app in a browser on live data at 04:07 Paris time and opens at most 3
`agent:triage` issues, with screenshots. No Claude, unless you start it by hand with "explore" ticked. Kill switch:
`AGENT_E2E_DISABLED`. Secrets: the App's, `ALCHEMY_API_KEY`, and `CLAUDE_CODE_OAUTH_TOKEN` for "explore". Everything
else, local commands included: `docs/agent/e2e.md`.

## Weekly protocol discovery

`.github/workflows/protocol-discovery.yml` runs once a week. The script prepares the data cheaply, Claude
decides, the workflow opens the issues. It never implements anything.

1. **Script** (`yarn discover:protocols`, `src/discovery/`, run through vitest like `check:rpc`; no Claude,
   no secret). It reads DefiLlama yields (`/pools`, plus `/protocols` for names, links and risk inputs) and
   keeps pools that are stablecoin, single-asset (`exposure: "single"`), on a mallow chain and at least
   $10M TVL each. Then it groups them by DefiLlama project and drops the projects an adapter covers and the
   ones already in an issue or PR (below). The 12 highest-TVL ones left are the shortlist
   (`discovery-shortlist.json`; `discovery-report.json` has everything, issue texts included).
2. **Claude** (Opus, prompt `scripts/agent/discovery-prompt.md`): read-only (Read, Glob, Grep;
   no Bash, no web, read-only `GITHUB_TOKEN`, no App token yet). It studies the shortlist and answers in
   structured output (`scripts/agent/discovery-schema.json`): 0 to 3 picks, **risk first** (OG, low-risk
   only), each with its reasoning; if none is low-risk enough, 1 to 3 next-best candidates instead.
3. **Issues**, with the mallow-agent App token (issues: write), created after Claude has finished:
   - one `agent:triage` issue per pick, `Protocol candidate: <name>`, with the data, links, DefiLlama risk
     notes and Claude's reasoning;
   - no pick: **one** proposal issue `Protocol candidates: none low-risk this week (…)` listing the next-best
     candidates, only if no proposal issue is open already;
   - a covered protocol **gone** from DefiLlama (its slugs have no pool at all): one `protocol removed`
     issue, deduped by `protocol-gone:<adapter>` (open or rejected → skip; closed as completed → new issue,
     a regression). Below the threshold only: a summary line, no issue.

The workflow checks Claude's answer again (slugs from the shortlist only, at most 3, no duplicates) and
cleans its text before it goes into a public issue (no mentions, headings, code fences or dedupe keys).
If the Claude step fails, no candidate issue is opened that week (the `gone` issues still are).

- **Schedule:** Sunday 03:37 Paris time, all year.
- **Kill switch:** set the repo variable `AGENT_DISCOVERY_DISABLED` to `true`, or disable the workflow.
- **Manual run:** Actions → protocol-discovery → Run workflow. Locally: `yarn discover:protocols` (no key,
  no GitHub state: nothing is dropped as already proposed), then read `discovery-shortlist.json`.
- **No weekly repeats.** Before the script runs, the workflow reads every issue and PR body for the keys
  `protocol-candidate:<slug>`, `protocol-gone:<adapter>` and `protocol-candidates-proposal`. A candidate whose
  key is in **any** issue or PR, open or closed (rejected, done, ADR merged or not), never reaches the
  shortlist again, and gets no new issue and no comment. A proposal issue carries the keys of all its
  candidates. To get a rejected protocol proposed again, delete the key from that issue or reopen it.
- **Config:** `src/discovery/config.ts`: threshold (`minPoolTvlUsd`), `shortlistSize` (12), `maxPicks` (3),
  the DefiLlama chain names of each enabled chain, and `coveredDefillamaProjects`, the explicit map adapter →
  DefiLlama project slugs. It is typed by `AdapterId`, so a new adapter without a line fails the type check.
  `aave-umbrella` has no slug of its own (DefiLlama lists Umbrella under `aave-v3`): no removal check.
- **Approval:** `agent:fix` on a candidate ships the protocol in **one PR** (`scripts/agent/fix-prompt.md`):
  the adapter (`src/adapters/<id>/`, registry, UI hook, discovery mapping, passing `yarn test:adapters`) and a
  mini decision record `docs/protocols/<id>.md` (format: `docs/protocols/README.md`). On a proposal issue,
  first comment the slug you want. If the adapter can't pass the live test, no PR: the agent comments the
  reason on the issue and removes `agent:fix`. Numbered ADRs stay for architecture decisions.
- **Secrets:** `MALLOW_AGENT_APP_ID`, `MALLOW_AGENT_PRIVATE_KEY`, and `ANTHROPIC_API_KEY` or
  `CLAUDE_CODE_OAUTH_TOKEN`. No RPC key: the job reads no chain.
- **Cost:** one short Claude run a week (Opus, at most 15 turns, one ~20 KB file to read). None when the
  shortlist is empty.
- Each run's summary lists the covered protocols, Claude's picks and the rest of the shortlist, and why every
  other candidate was left out. The report, shortlist and Claude's answer are run artifacts.

## Weekly code audit

`.github/workflows/code-audit.yml` looks for the bugs that no test covers yet: wrong amounts or APYs, missing positions,
blocked pages, security problems. The other sources check known things (adapters answer, amounts match the chain); this
one reads the code. It opens at most 2 `agent:triage` issues a run and never fixes anything.

1. **Scope** (`audit-prepare.sh`, no Claude): the app code (`src/` without tests and ABIs, `next.config.ts`) changed since
   the last successful audit. Nothing changed: the run stops there and uses no quota.
2. **Claude** (Opus, prompt `scripts/agent/audit-prompt.md`) reads it, knowing the titles of the open and rejected
   issues of all sources. It can only write under `audit/`, read git history and run the proof script: no web, no write
   token, no RPC key.
3. **Proof** (`audit-prove.sh`): each bug comes with a test, a vitest one or a Playwright one on recorded data. On a clean
   copy of the code and twice in a row, its `bug:` tests must fail on an `expect()` and its `control:` tests must pass.
   Anything else is dropped and listed in the run summary. The script can't tell whether the expected behaviour is the one
   you want: that's what triage is for, and the issue says which rule it relies on.
4. **Issues** (`audit-issues.sh`), from a second job with the App token. Each has the test, which the fix adds to the
   repo: from then on CI or the smoke test covers that bug, without Claude.

- **Schedule:** Wednesday 03:47 Paris time, all year. **Kill switch:** repo variable `AGENT_AUDIT_DISABLED` = `true`.
- **Manual run:** Actions → code-audit → Run workflow. `full` reads all the app code, opens at most 4 issues and uses
  much more quota. Start with one: the weekly runs then only read what changed after it.
- **Dedupe:** fingerprint `code-audit:<effect>:<file>:<function>`. Open or closed as *not planned* → skipped; closed as
  completed → new issue that links it.
- **Security problems:** the repo, its logs and its artifacts are public. The issue only says that something was proven;
  the details are thrown away. Ask Claude in a private session to find it again, and don't add `agent:fix`.
- **Cost:** subscription only (`CLAUDE_CODE_OAUTH_TOKEN`), one run a week, at most 50 turns and 25 minutes (`full`: 90
  and 45). Out of turns: what was proven is kept. Failed (no quota left, timeout): the run is red and the next one reads
  the same code again. Limits: `audit` and `auditFull` in `scripts/agent/config.json`.
- **Check a proof by hand:** `scripts/agent/audit-prove.sh audit/<name>` (needs `yarn install`; for a browser proof, also
  a built and started app and `E2E_BASE_URL`).

## Opening an issue from the command line

```bash
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md --dry-run
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md
```

It uses the App token from `~/.config/mallow-agent/token.sh` (App ID in `~/.config/mallow-agent/app-id`),
and skips creation if an issue (open or closed) already has the same Fingerprint.

## Limits

- One run per issue at a time. Turns, time, model and tools: `scripts/agent/config.json`.
- **Claude's job can't write to GitHub.** It has a read-only `GITHUB_TOKEN`, no App key and no OIDC token. Only the
  `publish` job has the App token, and it runs no code from the agent.
- `publish` (`scripts/agent/run-publish.sh`) refuses: changes under `.github/workflows/` when `workflowChanges`
  is off, commits not authored by mallow-agent, anything that looks like a secret, a push that isn't a
  fast-forward. Refused or unfinished work stays in the run's `agent-result` artifact for 30 days.
- **What a prompt injection could still take: the Claude key.** Claude runs in that job with web access and runs
  code it wrote. Keep a spend limit on the key.
- `protect-main` refuses direct pushes to `main`.

## Workflow changes

mallow-agent changes `.github/workflows/` in its normal PR when the issue or the `@mallow-agent` comment needs it,
and names the changed triggers, secrets and permissions there. Your merge is the only sign-off, but **a workflow
on a PR branch can run before it**: read the accepted risk in `docs/decisions/0014-agent-workflow-changes.md`
(to be reviewed on 2027-01-07).

- **App permission:** mallow-agent needs Workflows (read and write), else GitHub refuses the push.
- **Off switch:** set `workflowChanges` to `false` in `scripts/agent/config.json` on `main` (and update the two
  "workflowChanges on" checks in `scripts/agent/test.sh`).

## What mallow-agent can change, and what it can't

| To change | Where | Who |
|---|---|---|
| Model, turns, time, allowed tools | `scripts/agent/config.json` | mallow-agent, by PR |
| Prompts | `scripts/agent/*.md` | mallow-agent, by PR |
| What the workflows do (context, checks before publishing, issue texts, dedupe) | `scripts/agent/*.sh` | mallow-agent, by PR |
| What CI checks | `check:all` in `package.json` | mallow-agent, by PR |
| Node version | `.nvmrc` (and `Dockerfile`) | mallow-agent, by PR |
| Action versions | `.github/workflows/` | Dependabot, one PR a month |
| Triggers, schedules, who can start a run, job permissions, secret use | `.github/workflows/` | mallow-agent, by PR (`workflowChanges`) |
| Secret values, repo settings, App permissions | GitHub settings | Neozaru |

All of it still goes through a PR that Neozaru reviews. agent-fix and agent-review always take the scripts from
`main` (agent-conflicts too), so a PR can't change the scripts of its own run; its workflow files can run before the merge. Reasons:
`docs/decisions/0008-agent-work-publish-split.md` and `0014-agent-workflow-changes.md`.
