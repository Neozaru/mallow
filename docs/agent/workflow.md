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
   - creates the branch `agent/issue-<n>-<slug>`, makes a minimal fix, commits as `mallow-agent[bot]`;
   - runs lint, type check, build and `yarn test:adapters`;
   - opens a PR as `mallow-agent[bot]` with `Fixes #<n>`, a summary and the check results, and comments
     the PR link on the issue.
   - If it can't fix it safely, it comments why on the issue and removes `agent:fix` (back to triage).
   - If it crashes or runs out of turns or time, the workflow does that comment and removes the label itself.
4. **CI.** The PR triggers `.github/workflows/ci.yml` (lint, type check, build; live adapter tests as a
   non-blocking extra). Because the PR is pushed with the App token, CI runs on it.
5. **Review (Neozaru).** Review, request changes, or merge. The agent never merges, never pushes to `main`,
   and can't edit `.github/workflows/`. Merging closes the issue through `Fixes #<n>`.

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
- Claude commits on the same branch, runs lint, type check, build (+ `test:adapters` if `src/adapters/`
  changed) and pushes with one allowed command, `git push origin HEAD:refs/heads/<branch>`: no force push,
  no other branch, no new PR, never `main`;
- Claude replies once on the PR: what changed (with the check results), the answer to a question, or why
  it did nothing / what it needs from you. If it crashes or leaves no reply, the workflow posts one with
  the run link.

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
- No `ALCHEMY_API_KEY` (same reason as agent-fix). Same limits: 45 min, 80 turns.
- Stop a running review: cancel the run. Commits already pushed stay on the branch.
- Workflow changes (`.github/`) can't be made by the agent: it will say so and leave them to you.

## Automatic review (`agent-pr-review`)

When mallow-agent or Neozaru opens a PR, marks it ready for review, or pushes to it,
`.github/workflows/agent-pr-review.yml` runs a read-only review with a stronger model (`claude-opus-5-5`;
the authors use `claude-sonnet-5-5`) and posts **one** comment as `mallow-agent[bot]`: verdict (looks good /
concerns), blocking issues with `file:line`, non-blocking nits, and the PR's CI results as it saw them.
It only reads (diff, files, CI status): it runs no command.
Each new push updates the same comment. It never approves, requests changes, pushes or merges.

- Skipped for drafts, forks, other authors, and when `AGENT_FIX_DISABLED` is `true`.
- On mallow-agent PRs, every `CLAUDE.md` and `.claude/` (nested ones too) is taken from `main`, not from the PR.
- A new push cancels the running review. 15 min, 30 turns.
- To act on it on an agent PR: reply `@mallow-agent <instructions>` (see above).
- Design: `docs/decisions/0006-agent-pr-review.md`.

## Labels

| Label | Meaning | Who sets it |
|---|---|---|
| `agent:triage` | New report, waiting for Neozaru | Reporter (form or script) |
| `agent:fix` | Approved: the agent should fix it | Neozaru only (others are ignored) |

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
`inconclusive` and `pass` only appear in the run summary.

- **Schedule:** `7 1 * * *` = 01:07 UTC = 02:07 Paris in winter (CET). In summer (CEST) the same cron runs
  at 03:07 Paris; change it to `7 0 * * *` to keep 02:07.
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

## Weekly protocol discovery

`.github/workflows/protocol-discovery.yml` runs once a week. The script prepares the data cheaply, Claude
decides, the workflow opens the issues. It never implements anything.

1. **Script** (`yarn discover:protocols`, `src/discovery/`, run through vitest like `check:rpc`; no Claude,
   no secret). It reads DefiLlama yields (`/pools`, plus `/protocols` for names, links and risk inputs) and
   keeps pools that are stablecoin, single-asset (`exposure: "single"`), on a mallow chain and at least
   $10M TVL each. Then it groups them by DefiLlama project and drops the projects an adapter covers and the
   ones already in an issue or PR (below). The 12 highest-TVL ones left are the shortlist
   (`discovery-shortlist.json`; `discovery-report.json` has everything, issue texts included).
2. **Claude** (`claude-opus-5-5`, prompt `scripts/agent/discovery-prompt.md`): read-only (Read, Glob, Grep;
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

- **Schedule:** `37 1 * * 0` = Sunday 01:37 UTC = 02:37 Paris in winter (03:37 in summer; change it to
  `37 0 * * 0` to keep 02:37).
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

## Opening an issue from the command line

```bash
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md --dry-run
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md
```

It uses the App token from `~/.config/mallow-agent/token.sh` (App ID in `~/.config/mallow-agent/app-id`),
and skips creation if an issue (open or closed) already has the same Fingerprint.

## Limits

- One run per issue at a time; 45 min timeout; 80 Claude turns max.
- Claude's tools are an allowlist: read/edit files, the yarn checks, git (no force push), and `gh` for issue
  comments, labels and PR creation only (agent-review: PR view and comment, and one exact push command). agent-fix also has WebSearch/WebFetch (protocol docs, addresses), with
  Read denied on `/proc`, `.git/`, `$RUNNER_TEMP` and `~/.git*` (where tokens live); agent-review has no web access. No curl, no `gh api`, no `gh pr merge`, no edits under `.github/`.
- The App has no Workflows permission, so GitHub refuses any push that changes `.github/workflows/`.
- `protect-main` refuses direct pushes to `main`.
