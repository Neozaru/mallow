# ADR 0015: a changelog line and before/after screenshots on agent PRs

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-28, updated the same day by issue #92 (only what changed, one screen per image)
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
- **The shared menu (#92):** comparing whole pages (rejected: a menu change posted every page); **each page with the
  menu hidden, and the menu on its own** (chosen). Dialog shots compare the dialog without the page behind, for the
  same reason.
- **Image size (#92):** full pages (rejected: the change has to be searched for); **one screen at the first change**
  (chosen). The change is located on Playwright's diff image, and the screen is put together in the browser.

## Decision

1. `yarn e2e:shots <base>` builds the base and the PR, photographs the same pages of both on the PR's recorded data,
   desktop and phone, and keeps what differs: a page's own content (menu left out), a dialog, and the menu as one pair
   per device. Each image is one screen, the same area before and after, at the first change.
2. `pr-ui-screenshots.yml` runs it on `pull_request`, for `agent/*` branches of this repo, when `src/`, `public/` or the
   app's config changes. Two jobs, as in ADR 0008: `shots` runs the PR's code (read-only token, no secret) and uploads
   images; `publish` (`contents: write`, `pull-requests: write`, `GITHUB_TOKEN`) runs only the default branch's
   `ui-shots-comment.sh`, which takes small PNG files with a plain name, pushes them to `e2e-screenshots` and keeps one
   comment per PR, which says when a page also differs below the image. No difference: no comment (an earlier one is
   updated to say so).
3. `changelog/issue-<n>.md`, one line per PR. `publish` of agent-run adds one from the PR title when the agent forgot.

## Consequences

- An agent PR that changes the app gets one more job, which builds it twice.
- The images are what the PR's code drew: a PR could fake them. Read the diff; the screenshots only help.
- The workflow file of a PR branch is the one that runs, with its permissions (accepted risk of ADR 0014).
- The branch `e2e-screenshots` grows; delete it to free the space (old comments and issues lose their images).
- Only the listed pages are photographed: a change behind a click needs its own shot.
- Only the first screen with a change is shown; the comment says there is more below.
- The menu is found by its CSS class names, in both builds. If they are renamed, every page counts as changed until
  `e2e/shots.spec.ts` follows.
