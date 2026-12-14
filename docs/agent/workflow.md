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
   - runs lint, type check, build and `npm run test:adapters`;
   - opens a PR as `mallow-agent[bot]` with `Fixes #<n>`, a summary and the check results, and comments
     the PR link on the issue.
   - If it can't fix it safely, it comments why on the issue and removes `agent:fix` (back to triage).
   - If it crashes or runs out of turns or time, the workflow does that comment and removes the label itself.
4. **CI.** The PR triggers `.github/workflows/ci.yml` (lint, type check, build; live adapter tests as a
   non-blocking extra). Because the PR is pushed with the App token, CI runs on it.
5. **Review (Neozaru).** Review, request changes, or merge. The agent never merges, never pushes to `main`,
   and can't edit `.github/workflows/`. Merging closes the issue through `Fixes #<n>`.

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
| Fix needed changes | Review comments, follow-up commits |

## Retry, stop, disable

- **Retry** a fix: remove `agent:fix`, add a comment with more guidance if useful, then add `agent:fix` again.
- **Stop a running fix:** cancel the run in the Actions tab. Anything already pushed stays on its
  `agent/issue-*` branch; delete the branch if you don't want it.
- **Disable the agent:** set the repo variable `AGENT_FIX_DISABLED` to `true`
  (Settings → Secrets and variables → Actions → Variables), or disable the `agent-fix` workflow.
  Unset the variable to enable it again.
- **Cut access entirely:** suspend the `mallow-agent` App installation (Settings → GitHub Apps).

## Nightly protocol watch

`.github/workflows/protocol-watch.yml` runs `npm run test:adapters` against the live sources every night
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

## Opening an issue from the command line

```bash
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md --dry-run
scripts/agent/open-issue.sh docs/agent/seed-issues/01-kraken-proxy-tls.md
```

It uses the App token from `~/.config/mallow-agent/token.sh` (App ID in `~/.config/mallow-agent/app-id`),
and skips creation if an issue (open or closed) already has the same Fingerprint.

## Limits

- One run per issue at a time; 45 min timeout; 80 Claude turns max.
- Claude's tools are an allowlist: read/edit files, the npm checks, git (no force push), and `gh` for issue
  comments, labels and PR creation only. No web access, no `gh api`, no `gh pr merge`, no edits under `.github/`.
- The App has no Workflows permission, so GitHub refuses any push that changes `.github/workflows/`.
- `protect-main` refuses direct pushes to `main`.
