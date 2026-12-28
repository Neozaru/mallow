# ADR 0014: mallow-agent changes workflows in its normal PRs, with an off switch

- Status: **Accepted** when Neozaru merges it
- Date: 2026-12-28
- Scope: agent-fix and agent-review. Updates ADR 0002 (the App gets no Workflows permission) and 0008 (triggers,
  permissions and secrets need Neozaru's own push). Issue #88.
- To be reviewed on **2027-01-07**.

## Context

A change to `.github/workflows/` needed Neozaru's own push: the agent put the diff in its PR or reply, and
`publish` refused any result that touched a workflow.

## Options

1. **Keep it that way.** Rejected: every workflow change is applied by hand.
2. **A plan-only PR first, then the change.** Rejected: two approvals for one change.
3. **The normal PR, with Neozaru's merge as the only sign-off** (chosen by Neozaru).

## Decision

1. agent-fix and agent-review may edit `.github/workflows/` when the issue or the trigger comment needs it:
   actions pinned by SHA, minimal permissions, changed triggers, secrets and permissions named in the PR or reply.
2. **Off switch:** `workflowChanges` in `scripts/agent/config.json`. When it isn't `true` on `main`, `publish`
   refuses a result that touches a workflow. The secret scan and the other checks don't change.
3. **The App needs the Workflows permission** (read and write), which Neozaru grants in its settings and then
   approves on the installation
   ([GitHub docs](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)).
   Without it GitHub refuses the push.

## Accepted risk

- **A workflow on a PR branch can run before the merge.** A bad one (a mistake, or a prompt injection from an
  issue or a web page) could leak the secrets its run can read (Claude key, App private key, Alchemy key), or ask
  for `packages: write` and move the `:prod` image, which the server then deploys (ADR 0005).
- CI and the automatic review of that PR run the branch's own workflow files: they are no guard against it.
- App tokens created without `permission-*` inputs
  [inherit every installation permission](https://github.com/actions/create-github-app-token/blob/v3.5.0/README.md),
  so they get Workflows too.

## Consequences

- The switch only stops `publish`. It doesn't stop a workflow already pushed to a branch, nor a leaked App key:
  for that, delete the branch, rotate the secrets, or suspend the App.
- `yarn test:agent` checks that the committed config lets a workflow change through: turning the switch off
  also means updating those two checks in `scripts/agent/test.sh`, else `check:all` fails.
