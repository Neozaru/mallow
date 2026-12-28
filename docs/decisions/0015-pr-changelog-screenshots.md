# ADR 0015: a changelog line and before/after screenshots on agent PRs

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-28
- Scope: `changelog/`, `e2e/shots.spec.ts`, `pr-ui-screenshots.yml`, agent-fix and agent-review. Issue #86.

## Context

Neozaru wants every mallow-agent PR to say what changes for the user and, when the screen changes, to show it, without
spending Claude quota on the screenshots.

## Options

- **Screenshots:** taken by Claude in its run (costs quota, and it chooses what to show); by a hosted visual testing
  service (new dependency, account and secret); **by a Playwright script in its own workflow** (chosen: Playwright and
  the recorded data are there already, ADR 0012).
- **Changelog:** one `CHANGELOG.md` (PRs open at the same time conflict); written from PR titles at release time (titles
  are written for developers); **one file per issue** (chosen).
- **Comparing:** bytes of the PNG files (rejected: unchanged pages differed by a few anti-aliased pixels);
  **Playwright's image comparison**, color threshold 0.02 (chosen: no dependency).

## Decision

1. `yarn e2e:shots <base>` builds the base and the PR, photographs the same pages of both on the PR's recorded data,
   desktop and phone, and keeps the pairs that differ.
2. `pr-ui-screenshots.yml` runs it on `pull_request`, for `agent/*` branches of this repo, when `src/`, `public/` or the
   app's config changes. Two jobs, as in ADR 0008: `shots` runs the PR's code (read-only token, no secret) and uploads
   images; `publish` (`contents: write`, `pull-requests: write`, `GITHUB_TOKEN`) runs only the default branch's
   `ui-shots-comment.sh`, which takes small PNG files with a plain name, pushes them to `e2e-screenshots` and keeps one
   comment per PR. No difference: no comment (an earlier one is updated to say so).
3. `changelog/issue-<n>.md`, one line per PR. `publish` of agent-run adds one from the PR title when the agent forgot.

## Consequences

- An agent PR that changes the app gets one more job, which builds it twice.
- The images are what the PR's code drew: a PR could fake them. Read the diff; the screenshots only help.
- The workflow file of a PR branch is the one that runs, with its permissions (accepted risk of ADR 0014).
- The branch `e2e-screenshots` grows; delete it to free the space (old comments and issues lose their images).
- Only the listed pages are photographed: a change behind a click needs its own shot.
